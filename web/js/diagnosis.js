
/* Possible diagnoses from the complaints and history, and the Rx and advice phrases of a diagnosis.
   Fixed rules in data/diagnosis-rules.json (no model). They are suggestions only and need an ophthalmologist's review. */
const dx = (() => {
    let LIVE = null;
    const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const mk = term => new RegExp('(^|[^A-Za-z])' + reEsc(term) + '(?![A-Za-z])', term.length <= 3 ? 'g' : 'gi');
    const nk = s => String(s || '').toLowerCase().replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim();
    const PRIOR = { 'acute conjunctivitis':1.3, 'chronic conjunctivitis':1.2, 'dry eye syndrome':1.3, 'blepharitis/meibomitis':1.3, 'pterygium/pinguecula':1.3, 'acquired cataract':1.3, 'chalazion/hordeolum':1.3, 'corneal abrasion':1.2, 'bacterial keratitis':1.2, 'corneal and conjunctival foreign bodies':1.2, 'subconjunctival hemorrhage':1.2, 'diabetic retinopathy':1.2, 'primary open-angle glaucoma':1.2, 'acute angle closure glaucoma':1.2, 'anterior uveitis (iritis/iridocyclitis)':1.2, 'superficial punctate keratopathy':1.1, 'refractive error':1.3, 'trauma':0.3, 'corneal irregularity':0.5, 'corneal abnormality':0.5, 'corneal lesion':0.5, 'macular disease':0.6, 'chronic retinal disease':0.6, 'nonphysiologic':0.4, 'pharmacologic':0.5, 'corneal pathology':0.5, 'other':0.4, 'cardiac':0.5, 'renal':0.5 };
    const TIERW = { Common:8, Less:4, Rare:2, Listed:6 };
    function parseWhen(w) {
      const l = String(w || '').toLowerCase(), o = { lat:'', ons:'', pain:'', tier:'Listed' };
      if (/one eye/.test(l)) o.lat = 'Monocular'; else if (/both eyes/.test(l)) o.lat = 'Binocular';
      if (/sudden or comes and goes/.test(l)) o.ons = 'Acute/Transient'; else if (/sudden/.test(l)) o.ons = 'Acute'; else if (/comes and goes/.test(l)) o.ons = 'Transient'; else if (/gradual/.test(l)) o.ons = 'Chronic';
      if (/painless/.test(l)) o.pain = 'Painless'; else if (/painful/.test(l)) o.pain = 'Painful';
      if (/more common/.test(l)) o.tier = 'Common'; else if (/less common/.test(l)) o.tier = 'Less'; else if (/rare/.test(l)) o.tier = 'Rare';
      return o;
    }
    let RULES = null;
    function compile(r) {
      const R = { d:{}, byC:{}, c:[], f:[], rx:{} };
      (r.rx || []).forEach(x => { R.rx[nk(x.dx)] = x; });
      r.c.forEach(c => {
        const terms = [c.name.replace(/\s*\(.*?\)/g, '').toLowerCase()];
        (c.name.match(/\((.*?)\)/g) || []).forEach(x => terms.push(x.slice(1, -1).toLowerCase()));
        (c.syn || '').split(',').forEach(s => { s = s.trim().toLowerCase(); if (s) terms.push(s); });
        R.c.push({ id:nk(c.name), re:terms.filter((t, i) => t && terms.indexOf(t) === i).map(mk) });
      });
      const dx = n => { const k = nk(n); if (!R.d[k]) R.d[k] = [n, PRIOR[k] == null ? 1 : PRIOR[k]]; return k; };
      r.rows.forEach(row => {
        const p = parseWhen(row.when), c = nk(row.sym);
        row.dx.forEach((n, i) => { (R.byC[c] = R.byC[c] || []).push({ dx:dx(n), w:Math.max(0.5, TIERW[p.tier] - 0.25 * i), lat:p.lat, ons:p.ons, pain:p.pain, ctx:row.when }); });
      });
      r.f.forEach(f => {
        R.f.push({ id:f.name, re:(f.kw || '').split(',').map(s => s.trim()).filter(k => k.length > 2 || k === 'DM' || k === 'BP' || k === 'RA' || k === 'TB').map(mk), items:f.dx.map((n, i) => [dx(n), Math.max(1, 5 - i), f.add]) });
      });
      return R;
    }

    /* ===== suggestions ===== */
    const DOMINANT = /injury|trauma|welding/i, TRAUMA = /injury|trauma/i;
        const NEG = /(\bno|\bnil|\bnot|\bdenies|\bwithout|\bnon)[\s-]+([a-z]+\s+){0,3}$/i;
    function found(text, res) {
      for (const re of res) { re.lastIndex = 0; let m; while ((m = re.exec(text))) { const at = m.index + m[1].length; if (!NEG.test(text.slice(Math.max(0, at - 28), at))) return true; } }
      return false;
    }
    function detectFacets(t) {
      const l = t.toLowerCase(), out = { lat:'', on:'', pain:'' };
      if (/\b(both eyes?|bilateral|bilaterally|b\/l)\b/i.test(t) || /\b(OU|BE)\b/.test(t)) out.lat = 'Binocular';
      else if (/\b(right eye|left eye|one eye|unilateral|rt eye|lt eye)\b/i.test(t) || /\b(RE|LE|OD|OS)\b/.test(t)) out.lat = 'Monocular';
      if (/\b(transient|comes and goes|on and off|episodic|intermittent)\b/.test(l)) out.on = 'Transient';
      else if (/\b(sudden|suddenly|acute|overnight|since (this )?(morning|yesterday|today|last night)|\d+\s*(hours?|hrs?|days?)|few days)\b/.test(l)) out.on = 'Acute';
      else if (/\b(gradual|gradually|slow|slowly|progressive|chronic|\d+\s*(months?|years?|yrs?)|long standing)\b/.test(l)) out.on = 'Chronic';
      if (/\b(painless|no pain|without pain|not painful|pain ?free)\b/.test(l)) out.pain = 'Painless';
      else if (/\b(pain|painful|ache|aching|hurts)\b/.test(l)) out.pain = 'Painful';
      return out;
    }
    function rankKeys(chief, hist) {
      const cIds = RULES.c.filter(c => found(chief, c.re)).map(c => c.id), fIds = RULES.f.filter(f => found(hist, f.re)).map(f => f.id);
      const F = detectFacets(chief), score = {}, boosted = {}, dom = [];
      const trauma = fIds.some(x => TRAUMA.test(x));
      cIds.forEach(id => {
        const best = {};
        (RULES.byC[id] || []).forEach(r => {
          if (/traum|injur/i.test(r.ctx) && !trauma) return;
          if (F.lat && r.lat && r.lat !== F.lat) return;
          if (F.on && r.ons && !(r.ons === F.on || (r.ons === 'Acute/Transient' && (F.on === 'Acute' || F.on === 'Transient')))) return;
          if (F.pain && r.pain && r.pain !== F.pain) return;
          if (!best[r.dx] || r.w > best[r.dx].w) best[r.dx] = r;
        });
        Object.keys(best).forEach(dx => { score[dx] = (score[dx] || 0) + best[dx].w * RULES.d[dx][1]; });
      });
      fIds.forEach(id => {
        const f = RULES.f.find(x => x.id === id);
        f.items.forEach(([dx, b, add]) => {
          if (score[dx] === undefined && add && cIds.length) score[dx] = 0;
          if (score[dx] !== undefined) { score[dx] += b * 2; boosted[dx] = (boosted[dx] || '') + id + '|'; }
        });
        if (DOMINANT.test(id)) dom.push(id);
      });
      if (dom.length) Object.keys(score).forEach(dx => { if (!dom.some(d => (boosted[dx] || '').indexOf(d + '|') >= 0)) score[dx] *= 0.5; });
      return Object.keys(score).sort((a, b) => score[b] - score[a] || RULES.d[a][0].localeCompare(RULES.d[b][0])).slice(0, 10);
    }
    function rxOne(name) {
      const t = RULES.rx[nk(name)], com = LIVE.rx.find(r => /^(all|common)\b/i.test(r.dx));
      const whole = a => (a || []).map(x => String(x).trim().replace(/,$/, '')).filter(Boolean);   // one line in Excel is one button; commas inside a line are part of the text
      return { rx:whole((t ? t.rx : []).concat(com ? com.rx : [])), adv:whole((t ? t.adv : []).concat(t && t.review ? ['Review: ' + t.review] : [], com ? com.adv : [])) };
    }
    function rxLists(n) {
      if (!Array.isArray(n)) return rxOne(n);
      const out = { rx:[], adv:[] }, seen = {};
      n.forEach(x => { const L = rxOne(x); ['rx', 'adv'].forEach(k => { const add = L[k].filter(p => !/\d/.test(p) || !seen[k + p.toLowerCase()]); add.forEach(p => { seen[k + p.toLowerCase()] = 1; out[k].push(p); }); }); });
      return out;
    }

    return {
      load(rules) { LIVE = rules; RULES = compile(LIVE); },
      rank: (chief, systemic, ocular) => rankKeys(chief, systemic + '\n' + ocular + '\n' + chief).map(k => RULES.d[k][0]),
      rxPhrases: rxLists,
    };
})();
