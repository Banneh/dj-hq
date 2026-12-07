/* fixture: keys for rows K1 to K3 and the attribution proof (two keys with one text, an offscreen
   text, a title-only text, a replaced text, a bidi text, a clipped label) */
for (const lang of ['en', 'pl']) {
  I18N.add(lang, 'zk', {
    same1: 'Shared words',
    same2: 'Shared words',
    off: 'Drawn far to the left',
    title: 'Only in a tooltip',
    replaced: 'Replaced before the frame',
    bidi: 'Desert Wind ريح الصحراء (Extended Mix) רוח המדבר 2024',
    clip: 'A label far too long for its narrow box, so its end is cut away',
    ok: 'Fixture page',
  });
}
