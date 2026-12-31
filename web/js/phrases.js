/* Quick phrases shown under the complaint and history boxes (data/phrases.json). */
const phrases = (() => {
  let lists = { chief:[], systemic:[], ocular:[] };
  return { load(data) { lists = data; }, items: key => lists[key] || [] };
})();
