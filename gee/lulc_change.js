// =====================================================================
// LULC CHANGE DETECTION: MECHINAGAR MUNICIPALITY (2015, 2020, 2025)
// Data: Landsat 8/9 Collection 2 Level-2 (30 m). Classifier: Random Forest
// Keep your Imports: AOI2, Vegetation, Waterbody, Builtup, Agriculture, Roads
// =====================================================================

// ---------------- 1. SETTINGS ----------------
var YEARS = [2015, 2020, 2025];
var LABEL = 'Class';
var SCALE = 30;
var CRS = 'EPSG:32645';          // UTM 45N, for correct areas in eastern Nepal
var SMOOTH = true;               // 3x3 majority filter (removes salt-and-pepper)
var INCLUDE_ROADS = false;       // true = use road lines as extra Built-up training

// Class codes follow YOUR training data
var CODES = [0, 1, 2, 3];
var NAMES = ['Vegetation', 'Water', 'Builtup', 'Agriculture'];
var PALETTE = ['228B22', '1E90FF', 'FF0000', 'F4D03F'];
var VIS = {min: 0, max: 3, palette: PALETTE};

var aoi = AOI2.geometry();
Map.centerObject(aoi, 12);

// ---------------- 2. LANDSAT PRE-PROCESSING ----------------
function prepare(img) {
  // Remove fill, dilated cloud, cirrus, cloud, shadow, snow (bits 0-5)
  var clear = img.select('QA_PIXEL').bitwiseAnd(63).eq(0);
  var unsaturated = img.select('QA_RADSAT').eq(0);
  return img.select(['SR_B2', 'SR_B3', 'SR_B4', 'SR_B5', 'SR_B6', 'SR_B7'],
                    ['BLUE', 'GREEN', 'RED', 'NIR', 'SWIR1', 'SWIR2'])
            .multiply(0.0000275).add(-0.2)
            .updateMask(clear).updateMask(unsaturated);
}

var landsat = ee.ImageCollection('LANDSAT/LC08/C02/T1_L2')
  .merge(ee.ImageCollection('LANDSAT/LC09/C02/T1_L2'))
  .filterBounds(aoi)
  .filter(ee.Filter.lt('CLOUD_COVER', 70));

function addIndices(img) {
  var ndvi = img.normalizedDifference(['NIR', 'RED']).rename('NDVI');
  var ndbi = img.normalizedDifference(['SWIR1', 'NIR']).rename('NDBI');
  var mndwi = img.normalizedDifference(['GREEN', 'SWIR1']).rename('MNDWI');
  var evi = img.expression(
    '2.5 * (b("NIR") - b("RED")) / (b("NIR") + 6 * b("RED") - 7.5 * b("BLUE") + 1)'
  ).rename('EVI');
  var bsi = img.expression(
    '((b("SWIR1") + b("RED")) - (b("NIR") + b("BLUE"))) / ' +
    '((b("SWIR1") + b("RED")) + (b("NIR") + b("BLUE")))'
  ).rename('BSI');
  return img.addBands([ndvi, ndbi, mndwi, evi, bsi]);
}

// Same two seasons for every year, so years are comparable.
// Two seasons help to separate crops from permanent vegetation.
function seasonal(year, start, end, suffix) {
  var col = landsat.filterDate(year + start, year + end);
  print(year + ' ' + suffix + ' image count:', col.size());
  var img = addIndices(col.map(prepare).median());
  return img.regexpRename('$', '_' + suffix);
}

function composite(year) {
  return seasonal(year, '-01-01', '-05-01', 'dry')
    .addBands(seasonal(year, '-10-01', '-12-31', 'post'))
    .clip(aoi);
}

var composites = YEARS.map(composite);
var bands = composites[2].bandNames();

YEARS.forEach(function(y, i) {
  Map.addLayer(composites[i], {bands: ['NIR_post', 'RED_post', 'GREEN_post'],
    min: 0, max: 0.4}, 'False colour ' + y, false);
});

// ---------------- 3. TRAINING / TESTING SAMPLES (2025) ----------------
// Split each class separately (stratified 70/30)
var split = [Vegetation, Waterbody, Builtup, Agriculture].map(function(fc) {
  return fc.randomColumn('random', 42);
});
var allPoints = ee.FeatureCollection(split).flatten();
var trainPoints = allPoints.filter(ee.Filter.lt('random', 0.7));
var testPoints = allPoints.filter(ee.Filter.gte('random', 0.7));

function sample(points) {
  return composites[2].sampleRegions({
    collection: points, properties: [LABEL], scale: SCALE, tileScale: 8
  });
}

var trainSet = sample(trainPoints);
var testSet = sample(testPoints);

if (INCLUDE_ROADS) {
  // Lines give very many pixels, so keep only 60 and use them for training only
  var roadSamples = sample(Roads.map(function(f) { return f.set(LABEL, 2); }))
    .randomColumn('r', 7).sort('r').limit(60);
  trainSet = trainSet.merge(roadSamples);
}

print('Training samples per class:', trainSet.aggregate_histogram(LABEL));
print('Test samples per class:', testSet.aggregate_histogram(LABEL));

// ---------------- 4. CLASSIFIER AND ACCURACY ----------------
var classifier = ee.Classifier.smileRandomForest({
  numberOfTrees: 200, minLeafPopulation: 2, bagFraction: 0.7, seed: 42
}).train({features: trainSet, classProperty: LABEL, inputProperties: bands});

var matrix = testSet.classify(classifier)
  .errorMatrix(LABEL, 'classification', CODES);
print('--- ACCURACY (2025 only) ---');
print('Error matrix (rows = actual, columns = predicted):', matrix);
print('Overall accuracy:', matrix.accuracy());
print('Kappa:', matrix.kappa());
print('Producer accuracy:', matrix.producersAccuracy());
print('User accuracy:', matrix.consumersAccuracy());

// ---------------- 5. CLASSIFY ALL YEARS ----------------
var maps = composites.map(function(img) {
  var c = img.classify(classifier).rename('class');
  if (SMOOTH) c = c.focalMode(30, 'square', 'meters');
  return c.clip(aoi).toByte();
});

// Compare only pixels that have data in all three years
var common = maps[0].mask().and(maps[1].mask()).and(maps[2].mask());
maps = maps.map(function(m) { return m.updateMask(common); });

YEARS.forEach(function(y, i) {
  Map.addLayer(maps[i], VIS, 'LULC ' + y, i === 2);
});

// ---------------- 6. AREA STATISTICS ----------------
// Returns a dictionary {code: area in hectares}
function areaByCode(img) {
  var groups = ee.List(ee.Image.pixelArea().divide(1e4).addBands(img)
    .reduceRegion({
      reducer: ee.Reducer.sum().group({groupField: 1, groupName: 'code'}),
      geometry: aoi, scale: SCALE, crs: CRS, maxPixels: 1e13, tileScale: 4
    }).get('groups'));
  return ee.Dictionary(groups.iterate(function(item, acc) {
    item = ee.Dictionary(item);
    return ee.Dictionary(acc).set(
      ee.Number(item.get('code')).format('%d'), item.get('sum'));
  }, ee.Dictionary({})));
}

var areas = maps.map(areaByCode);

var areaTable = ee.FeatureCollection(CODES.map(function(c) {
  var a15 = ee.Number(areas[0].get(String(c), 0));
  var a20 = ee.Number(areas[1].get(String(c), 0));
  var a25 = ee.Number(areas[2].get(String(c), 0));
  return ee.Feature(null, {
    Class: NAMES[c],
    ha_2015: a15, ha_2020: a20, ha_2025: a25,
    change_2015_2020_ha: a20.subtract(a15),
    change_2020_2025_ha: a25.subtract(a20),
    change_2015_2025_ha: a25.subtract(a15),
    change_2015_2025_pct: a25.subtract(a15).divide(a15.max(0.01)).multiply(100)
  });
}));

print('--- AREA AND NET CHANGE ---');
print(ui.Chart.feature.byFeature(areaTable, 'Class',
  ['ha_2015', 'ha_2020', 'ha_2025', 'change_2015_2020_ha',
   'change_2020_2025_ha', 'change_2015_2025_ha', 'change_2015_2025_pct'])
  .setChartType('Table'));
print(ui.Chart.feature.byFeature(areaTable, 'Class',
  ['ha_2015', 'ha_2020', 'ha_2025'])
  .setChartType('ColumnChart')
  .setOptions({title: 'LULC area of Mechinagar', vAxis: {title: 'Hectares'}}));

// ---------------- 7. CHANGE DETECTION ----------------
function changeAnalysis(i, j) {
  var label = YEARS[i] + '_' + YEARS[j];
  // Code = from*10 + to. Example: 32 = Agriculture to Builtup
  var code = maps[i].multiply(10).add(maps[j]).toByte().rename('change');
  var d = areaByCode(code);

  var transition = ee.FeatureCollection(CODES.map(function(f) {
    var row = {From: NAMES[f]};
    CODES.forEach(function(t) {
      row['To_' + NAMES[t]] = d.get(String(f * 10 + t), 0);
    });
    return ee.Feature(null, row);
  }));

  var columns = ['From'].concat(NAMES.map(function(n) { return 'To_' + n; }));
  print('Transition matrix ' + label + ' (ha)',
    ui.Chart.feature.byFeature(transition, 'From', columns.slice(1))
      .setChartType('Table'));

  // Only changed pixels, coloured by their NEW class
  var changed = maps[j].updateMask(maps[i].neq(maps[j]));
  Map.addLayer(changed, VIS, 'Changed to (' + label + ')', false);

  Export.image.toDrive({
    image: code, description: 'Change_' + label, folder: 'GEE_Exports',
    region: aoi, scale: SCALE, crs: CRS, maxPixels: 1e13
  });
  Export.table.toDrive({
    collection: transition, description: 'Transition_' + label,
    folder: 'GEE_Exports', fileFormat: 'CSV', selectors: columns
  });
}

changeAnalysis(0, 1);   // 2015 to 2020
changeAnalysis(1, 2);   // 2020 to 2025
changeAnalysis(0, 2);   // 2015 to 2025

var newBuiltup = maps[0].neq(2).and(maps[2].eq(2)).selfMask();
Map.addLayer(newBuiltup, {palette: ['FF00FF']}, 'New Builtup 2015-2025', false);

// ---------------- 8. EXPORTS, BOUNDARY, LEGEND ----------------
YEARS.forEach(function(y, i) {
  Export.image.toDrive({
    image: maps[i], description: 'LULC_Mechinagar_' + y, folder: 'GEE_Exports',
    region: aoi, scale: SCALE, crs: CRS, maxPixels: 1e13
  });
});

Export.table.toDrive({
  collection: areaTable, description: 'LULC_Area_Change', folder: 'GEE_Exports',
  fileFormat: 'CSV'
});

Map.addLayer(AOI2.style({color: '000000', fillColor: '00000000'}), {}, 'Mechinagar');

var legend = ui.Panel({style: {position: 'bottom-left', padding: '8px'}});
legend.add(ui.Label('LULC', {fontWeight: 'bold'}));
NAMES.forEach(function(name, i) {
  legend.add(ui.Panel([
    ui.Label('', {backgroundColor: '#' + PALETTE[i], padding: '8px', margin: '2px'}),
    ui.Label(name, {margin: '2px 6px'})
  ], ui.Panel.Layout.flow('horizontal')));
});
Map.add(legend);

// ---------------- 9. PNG LINKS FOR THE WEBSITE ----------------
YEARS.forEach(function(y, i) {
  print('lulc_' + y + '.png', maps[i].visualize(VIS)
    .getThumbURL({region: aoi, dimensions: 1200, format: 'png'}));
});
