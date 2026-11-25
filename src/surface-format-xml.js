// A small, non-validating XML reader for GIfTI/CIFTI metadata. It never
// resolves DTDs or external resources, and rejects entity declarations.
const fail = message => { throw new Error(`表面文件XML无效：${message}`); };
const localName = name => name.split(':').at(-1);

export function decodeXML(value) {
  if (/&(?!(?:[A-Za-z][\w.-]*|#[xX][0-9a-fA-F]+|#[0-9]+);)/.test(value)) fail('字符实体未闭合');
  return value.replace(/&([^;]+);/g, (_, entity) => {
    const predefined = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (Object.hasOwn(predefined, entity)) return predefined[entity];
    if (/^#(?:x[0-9a-f]+|[0-9]+)$/i.test(entity)) {
      const number = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      if (number > 0 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff)) return String.fromCodePoint(number);
    }
    fail('不支持的字符实体');
  });
}

export function parseXML(input) {
  // Some standard GIfTI writers include this inert declaration. Ignore its
  // URL: never fetch a DTD, and still reject every internal/entity declaration.
  const xml = input.replace(/^\uFEFF/, '').replace(/\0+$/g, '').trim()
    .replace(/<!DOCTYPE\s+GIFTI\s+SYSTEM\s+(?:"[^"\[\]]*"|'[^'\[\]]*')\s*>/g, '');
  if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(xml)) fail('不允许DTD或外部实体');
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(xml)) fail('包含非法控制字符');
  const document = { name: '#document', attrs: Object.create(null), children: [], text: '' };
  const stack = [document]; let at = 0, nodes = 0;
  while (at < xml.length) {
    if (xml.startsWith('<!--', at)) {
      const end = xml.indexOf('-->', at + 4); if (end < 0) fail('注释未闭合'); at = end + 3; continue;
    }
    if (xml.startsWith('<?', at)) {
      const end = xml.indexOf('?>', at + 2); if (end < 0) fail('处理指令未闭合'); at = end + 2; continue;
    }
    if (xml.startsWith('<![CDATA[', at)) {
      const end = xml.indexOf(']]>', at + 9); if (end < 0 || stack.length < 2) fail('CDATA未闭合');
      stack.at(-1).text += xml.slice(at + 9, end); at = end + 3; continue;
    }
    if (xml[at] !== '<') {
      const end = xml.indexOf('<', at), next = end < 0 ? xml.length : end;
      const content = xml.slice(at, next);
      if (stack.length === 1 && content.trim()) fail('根节点外有内容');
      stack.at(-1).text += decodeXML(content); at = next; continue;
    }
    let end = at + 1, quote = null;
    for (; end < xml.length; end++) {
      const char = xml[end];
      if (quote) { if (char === quote) quote = null; }
      else if (char === '"' || char === "'") quote = char;
      else if (char === '>') break;
    }
    if (end === xml.length || quote) fail('标签未闭合');
    const tag = xml.slice(at + 1, end).trim(); at = end + 1;
    if (tag.startsWith('/')) {
      const name = tag.slice(1).trim();
      if (!/^[\w:.-]+$/.test(name) || stack.length < 2 || stack.at(-1).qualifiedName !== name) fail('标签嵌套不一致');
      stack.pop(); continue;
    }
    if (tag.startsWith('!')) fail('不支持的XML声明');
    const closed = /\/$/.test(tag), body = closed ? tag.slice(0, -1).trim() : tag;
    const match = body.match(/^([\w:.-]+)([\s\S]*)$/); if (!match) fail('标签名无效');
    const attrs = Object.create(null); let rest = match[2];
    while (rest.trim()) {
      const attr = rest.match(/^\s+([\w:.-]+)\s*=\s*(?:"([^\"]*)"|'([^']*)')/);
      if (!attr) fail('属性必须使用引号');
      const key = localName(attr[1]); if (Object.hasOwn(attrs, key)) fail('属性重复');
      attrs[key] = decodeXML(attr[2] ?? attr[3]); rest = rest.slice(attr[0].length);
    }
    const node = { name: localName(match[1]), qualifiedName: match[1], attrs, children: [], text: '' };
    stack.at(-1).children.push(node);
    if (++nodes > 100000 || stack.length > 64) fail('节点数量或嵌套深度过大');
    if (!closed) stack.push(node);
  }
  if (stack.length !== 1 || document.children.length !== 1) fail('根节点数量或闭合状态无效');
  return document.children[0];
}

export const children = (node, name) => node.children.filter(child => child.name === name);
export const child = (node, name) => children(node, name)[0];
export const textOf = node => node ? node.text + node.children.map(textOf).join('') : '';
export function metadataOf(node) {
  const metadata = Object.create(null), container = child(node, 'MetaData');
  if (!container) return metadata;
  for (const item of children(container, 'MD')) {
    const key = textOf(child(item, 'Name')).trim(), value = textOf(child(item, 'Value')).trim();
    if (key) metadata[key] = value;
  }
  return metadata;
}
