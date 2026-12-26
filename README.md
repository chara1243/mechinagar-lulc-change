# Mechinagar LULC Change (2015, 2020, 2025)

Land use and land cover change detection for Mechinagar Municipality, Jhapa, Nepal.

**Author:** Charan Bhattarai

## Method
- Landsat 8/9 Collection 2 Level-2, 30 m
- Dry and post-monsoon composites with NDVI, NDBI, MNDWI, EVI, BSI
- Random Forest (200 trees), post-classification change detection
- Classes: Vegetation, Water, Built-up, Agriculture



## Limitations
The model is trained and tested on 2025 samples. 2015 and 2020 are not independently validated.
