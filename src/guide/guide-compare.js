// Native range semantics supply touch, keyboard, Home/End and screen reader support.
export function mountComparison(container, pair, lang) {
  const before = pair.before[lang];
  const after = pair.after[lang];
  container.innerHTML = `
    <img src="./guide-assets/${pair.files[1]}" alt="${after}" draggable="false">
    <img class="before" src="./guide-assets/${pair.files[0]}" alt="${before}" draggable="false">
    <span class="before-label">${before}</span>
    <span class="after-label">${after}</span>
    <div class="divider" aria-hidden="true"><b>↔</b></div>
    <input type="range" min="0" max="100" value="${pair.split ?? 50}" step="1"
      aria-label="${before} / ${after}">`;
  const slider = container.querySelector('input');
  function update() {
    container.style.setProperty('--split', slider.value + '%');
    slider.setAttribute(
      'aria-valuetext',
      `${before} ${slider.value}%, ${after} ${100 - slider.value}%`,
    );
  }
  slider.oninput = update;
  update();
}
