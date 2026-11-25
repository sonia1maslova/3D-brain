/** Display-only hemisphere controls. Never infer anatomical side from ID or x. */
export function normalizeHemisphereDisplay(value = {}) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw Error('半球显示设置无效。');
  const mode = value.mode ?? 'both', gap = Number(value.gap ?? 0);
  if (!['both', 'left', 'right'].includes(mode)) throw Error('请选择双侧、左脑或右脑。');
  if (!Number.isFinite(gap)) throw Error('半球间距必须是有限数值。');
  return { mode, gap: Math.max(0, Math.min(120, gap)) };
}

export function inferHemisphere(label) {
  if (!label) return null;
  const explicit = typeof label === 'object' ? String(label.hemisphere || '').toLowerCase() : '';
  if (['left', 'lh', 'l'].includes(explicit)) return 'left';
  if (['right', 'rh', 'r'].includes(explicit)) return 'right';
  const values = typeof label === 'string' ? [label] : [label.name, label.nameZh, label.nameEn, label.name_zh, label.name_en];
  let left = false, right = false;
  for (const value of values) {
    if (typeof value !== 'string') continue;
    left ||= /(^|[^a-z0-9])(lh|left)(?=$|[^a-z0-9])/i.test(value) || value.includes('左');
    right ||= /(^|[^a-z0-9])(rh|right)(?=$|[^a-z0-9])/i.test(value) || value.includes('右');
  }
  return left === right ? null : left ? 'left' : 'right';
}

export function hemisphereOffset(side, settings) {
  if (settings.mode !== 'both' || !settings.gap) return 0;
  return side === 'left' ? -settings.gap / 2 : side === 'right' ? settings.gap / 2 : 0;
}

export function hemisphereVisible(side, settings) {
  return settings.mode === 'both' || side === settings.mode;
}
