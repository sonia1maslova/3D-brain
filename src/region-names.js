// Only the known Schaefer 7-network vocabulary is translated. Custom atlas
// names stay as supplied unless their label table contains an explicit name.
const NETWORK_NAMES = Object.freeze({
  Vis: { zh: '视觉网络', en: 'Visual' },
  SomMot: { zh: '躯体运动网络', en: 'Somatomotor' },
  DorsAttn: { zh: '背侧注意网络', en: 'Dorsal attention' },
  SalVentAttn: { zh: '显著性 / 腹侧注意网络', en: 'Salience / ventral attention' },
  Limbic: { zh: '边缘网络', en: 'Limbic' },
  Cont: { zh: '控制网络', en: 'Control' },
  Default: { zh: '默认网络', en: 'Default mode' },
});

const text = value => typeof value === 'string' ? value.trim() : '';

/**
 * Display one language at a time. Anatomical abbreviations in parcel suffixes
 * are retained verbatim: translating a network is not an anatomical relabeling.
 * Explicit nameZh/nameEn fields take priority, without modifying the label.
 */
export function regionName(label, id, language = 'zh') {
  const lang = language === 'en' ? 'en' : 'zh';
  const explicit = text(label?.[lang === 'zh' ? 'nameZh' : 'nameEn']);
  if (explicit) return explicit;
  const original = text(label?.name);
  const match = original.match(/^7Networks_(LH|RH)_([^_]+)_(.+)$/);
  if (match && NETWORK_NAMES[match[2]]) {
    const hemisphere = lang === 'zh'
      ? (match[1] === 'LH' ? '左' : '右')
      : (match[1] === 'LH' ? 'Left' : 'Right');
    return `${hemisphere} · ${NETWORK_NAMES[match[2]][lang]} ${match[3]}`;
  }
  if (original) return original;
  // A table may supply only a translated name. Keep that available name rather
  // than pretending a translation exists or hiding the user's label entirely.
  const other = text(label?.[lang === 'zh' ? 'nameEn' : 'nameZh']);
  return other || (lang === 'zh' ? `脑区 ${id}` : `Region ${id}`);
}

/** Search across ID, original spelling, and both display languages. */
export function regionSearchText(label, id) {
  return [...new Set([
    String(id), text(label?.name), text(label?.nameZh), text(label?.nameEn),
    regionName(label, id, 'zh'), regionName(label, id, 'en'),
  ].filter(Boolean))].join('\n');
}

export function hasDistinctNameLanguages(label, id) {
  return regionName(label, id, 'zh') !== regionName(label, id, 'en');
}

/** Prefer explicit hemisphere information in the source name, then translations. */
export function regionHemisphere(label) {
  if(label?.hemisphere==='left'||label?.hemisphere==='right')return label.hemisphere;
  for(const name of [text(label?.name),text(label?.nameZh),text(label?.nameEn)]){
    if(/(?:^|_)LH(?:_|$)|\bLeft\b|左/i.test(name))return 'left';
    if(/(?:^|_)RH(?:_|$)|\bRight\b|右/i.test(name))return 'right';
  }
  return null;
}
