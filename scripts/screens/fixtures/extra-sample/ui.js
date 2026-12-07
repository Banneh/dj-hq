/* XSAMPLE: an input of the generic extra scenario file. It has two roles: as the group's prelude it
   runs before any page script (no dictionary yet) and only counts its runs; served by the host
   loader it adds the group's two keys. */
(function () {
  if (typeof I18N === 'undefined') { window.__xsamplePrelude = (window.__xsamplePrelude || 0) + 1; return; }
  for (const lang of ['en', 'pl']) I18N.add(lang, 'xsample', { title: 'XSAMPLE card title', note: 'XSAMPLE note under the card' });
  window.__xsampleLoaded = true;
})();
