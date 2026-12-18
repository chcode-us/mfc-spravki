/* Integration checks run with the existing isolated cloud fixture. */
module.exports = async function checkArchiveTools(page, assert, state) {
  const action = (name, id) => page.locator('[data-action="' + name + '"]' +
    (id ? '[data-id="' + id + '"]' : '')).first();
  const fieldName = await page.evaluate(() => db.templates[0].fields[0].name);
  await page.locator('#field-search').check();
  await page.locator('#search').fill(fieldName);
  assert.ok(await page.locator('.form-fields').count());
  await page.locator('.form-fields summary').first().click();
  assert.ok((await page.locator('.form-fields[open]').innerText()).includes(fieldName));
  await page.locator('#search').fill('');
  await page.locator('#catalog-order').selectOption('title');
  assert.equal(await page.locator('.card strong').first().innerText(),
    await page.evaluate(() => db.templates.map(t => t.title).sort((a,b) => a.localeCompare(b,'ru',{numeric:true}))[0]));

  const original = state.records;
  const r = original[0];
  state.records = [
    {...r, id:'T-201',desk:'01',printedAt:'2026-03-03',printCount:2},
    {...r, id:'T-202',desk:'02',printedAt:'2026-03-01',printCount:5},
    {...r, id:'T-203',desk:'01',printedAt:null,printCount:0},
  ];
  state.rev++;
  await action('nav','archive').click();
  await page.locator('.copy-id[data-id="T-201"]').waitFor();
  const ids = () => page.locator('.copy-id').evaluateAll(nodes => nodes.map(n => n.dataset.id));
  await action('filters').click();
  await page.locator('#search-field').selectOption('applicant');
  await page.locator('#search').fill('T-201');
  assert.deepEqual(await ids(), []);
  await page.locator('#search-field').selectOption('number');
  assert.deepEqual(await ids(), ['T-201']);
  await action('clear-filter','search').click();
  await page.locator('#desk-filter').selectOption('01');
  await page.locator('#print-filter').selectOption('never');
  assert.deepEqual(await ids(), ['T-203']);
  await page.locator('#print-filter').selectOption('repeat');
  assert.deepEqual(await ids(), ['T-201']);
  await action('clear-filter','desk-filter').click();
  await page.locator('#sort').selectOption('prints');
  assert.deepEqual(await ids(), ['T-202','T-201']);
  await page.locator('#sort').selectOption('lastPrint');
  assert.deepEqual(await ids(), ['T-201','T-202']);
  await action('selection-summary').click();
  assert.deepEqual(await page.locator('.selection-summary dd').allTextContents(), ['2','2','7']);
  await action('close').click();
  await page.evaluate(() => Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text => {window.copiedNumbers=text;}}}));
  await action('copy-numbers').click();
  assert.equal(await page.evaluate(() => window.copiedNumbers), 'T-201\nT-202');
  const range = () => page.evaluate(() => [$('#date').value,$('#until').value]);
  for (const month of ['current','previous']) {
    await action('month-range',month).click();
    const [start,end] = await range();
    assert.ok(start.endsWith('-01') && start <= end);
    assert.equal(start.slice(0,7), end.slice(0,7));
    if (month === 'current') assert.equal(end, await page.evaluate(() => day()));
    else assert.ok(end < await page.evaluate(() => day().slice(0,7)+'-01'));
  }
  await action('reset').first().click();
  assert.equal(await page.locator('#date').inputValue(), '');
  assert.equal(await page.evaluate(() => {
    const sidebarButton = $('#sections button');
    renderArchive();
    return sidebarButton === $('#sections button');
  }), true);
  state.records = original;
  state.rev++;
  // A reload restores the mock server's original records and catalog state.
};
