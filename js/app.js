// Map switcher: reads images/lulc_YEAR.png
const map = document.getElementById('map');
const missing = document.getElementById('missing');
const buttons = document.querySelectorAll('button[data-year]');

function show(year) {
  buttons.forEach(b => b.setAttribute('aria-pressed', b.dataset.year === year));
  map.hidden = false;
  missing.hidden = true;
  map.onerror = () => {
    map.hidden = true;
    missing.hidden = false;
    missing.textContent = `Add images/lulc_${year}.png to show the ${year} map.`;
  };
  map.alt = `Land cover map of Mechinagar, ${year}`;
  map.src = `images/lulc_${year}.png`;
}
buttons.forEach(b => b.addEventListener('click', () => show(b.dataset.year)));
show('2025');

// Results table: reads the CSV exported by Earth Engine
function parseLine(line) {
  const cells = [''];
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (ch === ',' && !quoted) cells.push('');
    else cells[cells.length - 1] += ch;
  }
  return cells;
}

fetch('data/LULC_Area_Change.csv')
  .then(r => { if (!r.ok) throw new Error('no file'); return r.text(); })
  .then(text => {
    const [head, ...rows] = text.trim().split(/\r?\n/).map(parseLine);
    const cols = [['Class', 'Class'], ['ha_2015', '2015 (ha)'], ['ha_2020', '2020 (ha)'],
      ['ha_2025', '2025 (ha)'], ['change_2015_2025_ha', 'Change (ha)']];
    const table = document.createElement('table');
    const add = (values, tag) => {
      const tr = table.insertRow();
      values.forEach(v => {
        const cell = document.createElement(tag);
        cell.textContent = v;
        tr.appendChild(cell);
      });
    };
    add(cols.map(c => c[1]), 'th');
    rows.forEach(row => add(cols.map(([key]) => {
      const v = row[head.indexOf(key)];
      return key === 'Class' ? v : Math.round(Number(v)).toLocaleString('en-US');
    }), 'td'));
    const box = document.getElementById('results');
    box.className = 'table';
    box.replaceChildren(table);
  })
  .catch(() => {}); // keep the "add your results" message
