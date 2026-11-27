/* ===== V4: TRÌNH SOẠN THẢO PHIM TOÀN TRANG (thêm + sửa, kiểu vGo) ===== */
(function () {
  const SRCS = {
    nc: { n: 1, name: "SV1 · NguonC", tag: "NguonC", api: () => MovieAPI },
    kk: { n: 2, name: "SV2 · KKPhim", tag: "KKPhim", api: () => KKPhimAPI },
    vp: { n: 3, name: "SV3 · VodPhim", tag: "VodPhim", api: () => VodPhimAPI },
  };
  const SRC_BY_N = { 1: "nc", 2: "kk", 3: "vp" };
  const STATUSES = ["Đang chiếu", "Hoàn thành", "Sắp chiếu", "Trailer"];
  const FORMATS = ["4K", "HD"];
  const PAGE = 20;
  const SQL_HINT = "ALTER TABLE movies\n  ADD COLUMN IF NOT EXISTS extra jsonb,\n  ADD COLUMN IF NOT EXISTS hidden boolean DEFAULT false,\n  ADD COLUMN IF NOT EXISTS quality text,\n  ADD COLUMN IF NOT EXISTS logo text,\n  ADD COLUMN IF NOT EXISTS embedurl3 text;";

  const ED = { id: null, f: {}, rows: [], sv: 1, page: 0, q: "", flt: "", tab: "thumb", slugAuto: true, missing: [], bound: false,
    impFilter: { source: "all", country: "", year: "", type: "", verified: false }, sug: [] };
  const g = (id) => document.getElementById(id);
  const esc = (s) => escHtml(String(s == null ? "" : s));
  const setv = (id, v) => { const e = g(id); if (e) e.value = v == null ? "" : v; };
  const num = (v) => parseInt(v) || 0;
  /** "45 phút" / 45 / "45" -> "45"; "1h 53m" -> "113"; dùng chung cho ô number và API. */
  const durMinutes = (v) => {
    const s = String(v == null ? "" : v).trim();
    if (!s) return "";
    const hm = s.match(/(\d+)\s*h(?:\s*(\d+)\s*m)?/i);
    if (hm) return String(parseInt(hm[1], 10) * 60 + parseInt(hm[2] || 0, 10));
    const m = s.match(/(\d+)\s*(?:ph[uú]t|phut|minutes?|mins?|m)\b/i);
    if (m) return m[1];
    return /^\d+$/.test(s) ? s : "";
  };

  function newRow(name) { return { name: name || "", s: [{ link: "", m3u8: "", dub: "", m3u8Dub: "" }, { link: "", m3u8: "", dub: "", m3u8Dub: "" }, { link: "", m3u8: "", dub: "", m3u8Dub: "" }] }; }

  function edBlank() {
    return {
      title: "", titleEn: "", slug: "", desc: "", status: "Đang chiếu", theater: false, featured: false, trailer: "", videoCode: "",
      duration: "", totalEp: "", currentEp: "", notice: "", poster: "", thumb: "", logo: "", slider: "", seriesGroup: "", partNumber: "",
      tmdbId: "", imdbId: "", tmdbScore: "", imdbScore: "", genres: [], countries: [], type: "series",
      year: String(new Date().getFullYear()), sub: "Vietsub", quality: "", cast: "", director: "", seoTitle: "", metaDesc: "", tags: "",
      views: 0, likes: 0, dislikes: 0, published: true, embed: ["", "", ""], embedDub: ["", "", ""], m3u8: ["", "", ""], m3u8Dub: ["", "", ""], shows: [], sourceSlug: {},
    };
  }

  function edFromMovie(m) {
    const x = m.extra || {};
    const b = edBlank();
    const m3 = Array.isArray(x.m3u8) ? x.m3u8 : [];
    return Object.assign(b, {
      title: m.title || "", titleEn: m.titleEn || "", slug: x.slug || _slug(m.title), desc: (m.desc || "").replace(/&nbsp;/g, " "),
      status: m.type === "series" ? (x.status === "Trailer" ? "Trailer" : (m.epStatus || "Đang chiếu")) : (x.status || "Hoàn thành"),
      theater: !!x.theater, featured: !!x.featured, trailer: x.trailer || "", videoCode: x.videoCode || "", duration: durMinutes(x.duration),
      totalEp: m.totalEp || "", currentEp: m.currentEp || "", notice: x.notice || "", poster: m.poster || "", thumb: m.backdrop || "",
      logo: m.logo || "", slider: x.slider || "", seriesGroup: m.seriesGroup || "", partNumber: m.partNumber || "",
      tmdbId: x.tmdbId || "", imdbId: x.imdbId || "", tmdbScore: x.tmdbScore || "", imdbScore: x.imdbScore || "",
      genres: String(m.genre || "").split(",").map((s) => s.trim()).filter(Boolean),
      countries: Array.isArray(x.countries) && x.countries.length ? x.countries.slice() : (m.country ? [m.country] : []),
      quality: _normQuality(m.quality) || _normQuality(Array.isArray(x.formats) ? x.formats[0] : "") || "",
      type: m.type === "series" ? "series" : "movie", year: String(m.year || ""), sub: m.sub || "Vietsub",
      cast: x.cast || "", director: x.director || "", seoTitle: x.seoTitle || "", metaDesc: x.metaDesc || "", tags: x.tags || "",
      views: num(x.views), likes: num(x.likes), dislikes: num(x.dislikes), published: m.hidden !== true,
      embed: [m.embedUrl || "", m.embedUrl2 || "", m.embedUrl3 || ""],
      embedDub: [m.embedUrlDub || (x.dubEmbeds && x.dubEmbeds.nc) || m.nguonc_embed_lt || "", m.embedUrl2Dub || (x.dubEmbeds && x.dubEmbeds.kk) || "", m.embedUrl3Dub || (x.dubEmbeds && x.dubEmbeds.vp) || ""],
      m3u8: [m3[0] || "", m3[1] || "", m3[2] || ""],
      m3u8Dub: [m.m3u8UrlDub || (x.m3u8Dub && x.m3u8Dub[0]) || "", (x.m3u8Dub && x.m3u8Dub[1]) || "", (x.m3u8Dub && x.m3u8Dub[2]) || ""],
      shows: Array.isArray(x.shows) ? x.shows.slice() : [],
      sourceSlug: Object.assign({}, x.sourceSlug || {}, {
        nc: (x.sourceSlug && x.sourceSlug.nc) || m.ophimSlug || m.ophim_slug || "",
        kk: (x.sourceSlug && x.sourceSlug.kk) || m._kkSlug || "",
        vp: (x.sourceSlug && x.sourceSlug.vp) || m._vpSlug || "",
      }),
    });
  }

  function edRowsFrom(m) {
    return (m.episodes || []).map((e) => {
      const r = newRow(e.name || "");
      r.s[0] = { link: e.link || "", m3u8: e.m3u8 || "", dub: e.linkDub || "", m3u8Dub: e.m3u8Dub || "" };
      r.s[1] = { link: e.link2 || "", m3u8: e.m3u8_2 || "", dub: e.link2Dub || "", m3u8Dub: e.m3u8_2Dub || "" };
      r.s[2] = { link: e.link3 || "", m3u8: e.m3u8_3 || "", dub: e.link3Dub || "", m3u8Dub: e.m3u8_3Dub || "" };
      return r;
    });
  }

  const normTitle = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

  const DURATION_SOURCES = [
    {
      name: "KKPhim",
      detail: (slug) => `${KKPHIM_API_BASE}/phim/${encodeURIComponent(slug)}`,
      search: (t) => KKPhimAPI.search(t),
      items: (s) => (s && s.data && s.data.items) || [],
    },
    {
      name: "NguonC",
      detail: (slug) => `${MOVIE_API_BASE}/film/${encodeURIComponent(slug)}`,
      search: (t) => MovieAPI.search(t),
      items: (s) => (s && s.data && s.data.items) || [],
    },
    {
      name: "VodPhim",
      detail: (slug) => `${VODPHIM_API_BASE}/phim/${encodeURIComponent(slug)}`,
      search: (t) => VodPhimAPI.search(t),
      items: (s) => (s && s.data && s.data.items) || [],
    },
  ];

  /** Lấy số phút lần lượt KKPhim → NguonC → VodPhim.
   *  Mỗi nguồn: thử slug có sẵn, rồi tìm theo tên; chỉ nhận kết quả khớp tên. */
  async function fetchApiDuration(m) {
    if (!m) return null;
    const slugs = [];
    const pushSlug = (v) => { const s = String(v || "").trim(); if (s && slugs.indexOf(s) < 0) slugs.push(s); };
    pushSlug(m.extra && m.extra.slug);
    pushSlug(m.extra && m.extra.ophim_slug);
    pushSlug(m.ophim_slug);
    pushSlug(_slug(m.title));
    const titles = [m.title, m.titleEn].map(normTitle).filter(Boolean);
    const queries = [];
    titles.forEach((t) => {
      if (queries.indexOf(t) < 0) queries.push(t);
      const short = t.split(" ").slice(0, 3).join(" ");
      if (short && short !== t && queries.indexOf(short) < 0) queries.push(short);
    });
    const sameName = (jm) => {
      const names = [jm.name, jm.origin_name, jm.original_name, jm.name_en].map(normTitle).filter(Boolean);
      return names.some((n) => titles.indexOf(n) >= 0);
    };
    // Cùng slug có thể trỏ đến phim khác ở nguồn khác → khi thử slug phải so tên.
    const timeOf = (j, needMatch) => {
      const jm = j && j.movie;
      if (!jm || (needMatch && !sameName(jm))) return "";
      return durMinutes(jm.time || jm.duration || jm.thoi_luong);
    };

    for (let si = 0; si < DURATION_SOURCES.length; si++) {
      const src = DURATION_SOURCES[si];
      for (let i = 0; i < slugs.length; i++) {
        try {
          const r = await fetchWithTimeout(src.detail(slugs[i]), 8000);
          if (!r.ok) continue;
          const j = await r.json();
          const min = timeOf(j, true);
          if (min) return { minutes: min, slug: slugs[i], source: src.name };
        } catch (e) { console.warn(src.name + " duration lỗi:", e); }
      }
      for (let i = 0; i < queries.length; i++) {
        try {
          const s = await src.search(queries[i]);
          const items = src.items(s);
          const hit = items.find((x) => {
            const a = normTitle(x.name), b = normTitle(x.origin_name);
            return titles.indexOf(a) >= 0 || titles.indexOf(b) >= 0;
          });
          if (!hit) continue;
          const direct = durMinutes(hit.time || hit.duration);
          if (direct) return { minutes: direct, slug: hit.slug || queries[i], source: src.name };
          if (!hit.slug) continue;
          const r = await fetchWithTimeout(src.detail(hit.slug), 8000);
          if (!r.ok) continue;
          const j = await r.json();
          const min = timeOf(j);
          if (min) return { minutes: min, slug: hit.slug, source: src.name };
        } catch (e) { console.warn(src.name + " duration search lỗi:", e); }
      }
    }
    return null;
  }

  /** Lấy TMDB ID / điểm và IMDb ID / điểm; ưu tiên API, fallback OMDb + TMDB (có key). */
  async function fetchApiRatings(m, opts) {
    if (!m) return null;
    const slugs = [];
    const pushSlug = (v) => { const s = String(v || "").trim(); if (s && slugs.indexOf(s) < 0) slugs.push(s); };
    pushSlug(m.extra && m.extra.slug);
    pushSlug(m.extra && m.extra.ophim_slug);
    pushSlug(m.ophim_slug);
    pushSlug(_slug(m.title));
    const titles = [m.title, m.titleEn].map(normTitle).filter(Boolean);
    const queries = [];
    titles.forEach((t) => {
      if (queries.indexOf(t) < 0) queries.push(t);
      const short = t.split(" ").slice(0, 3).join(" ");
      if (short && short !== t && queries.indexOf(short) < 0) queries.push(short);
    });
    const sameName = (jm) => {
      const names = [jm.name, jm.origin_name, jm.original_name, jm.name_en].map(normTitle).filter(Boolean);
      return names.some((n) => titles.indexOf(n) >= 0);
    };
    const got = {};
    const merge = (r, src) => {
      if (!r) return false;
      let changed = false;
      Object.keys(r).forEach((k) => { if (!got[k] && r[k]) { got[k] = r[k]; changed = true; } });
      if (changed) { if (!got._sources) got._sources = []; if (got._sources.indexOf(src) < 0) got._sources.push(src); }
      return changed;
    };
    const pickScore = (obj, keys) => {
      if (!obj) return "";
      for (const k of keys) {
        if (obj[k] == null || obj[k] === "") continue;
        const v = parseFloat(obj[k]);
        if (v > 0 && v <= 10) return v.toFixed(1);
      }
      return "";
    };
    const rateOf = (j, needMatch) => {
      const jm = j && j.movie;
      if (!jm || (needMatch && !sameName(jm))) return null;
      const tm = jm.tmdb || {}, im = jm.imdb || {};
      const tid = String(tm.id || jm.tmdb_id || "").replace(/^(tv|movie)[-:]?/i, "");
      const iid = String(im.id || jm.imdbId || "").trim();
      // 3 SV dùng tên field khác nhau: đọc cả vote_average / rating / score ở cả object con lẫn movie.
      const ts = pickScore(tm, ["vote_average", "voteAverage", "rating", "score"]) || pickScore(jm, ["tmdb_score", "tmdbScore", "vote_average"]);
      const is = pickScore(im, ["vote_average", "rating", "imdbRating", "imdb_rating", "score"]) || pickScore(jm, ["imdb_score", "imdbScore"]);
      const out = {};
      if (/^\d+$/.test(tid)) out.tmdbId = (/movie/i.test(String(tm.type)) || jm.type === "single" ? "movie" : "tv") + tid;
      if (ts) out.tmdbScore = ts;
      if (/^tt\d+$/i.test(iid)) out.imdbId = iid;
      if (is) out.imdbScore = is;
      return Object.keys(out).length ? out : null;
    };

    for (let si = 0; si < DURATION_SOURCES.length; si++) {
      const src = DURATION_SOURCES[si];
      for (let i = 0; i < slugs.length; i++) {
        try {
          const r = await fetchWithTimeout(src.detail(slugs[i]), 8000);
          if (!r.ok) continue;
          merge(rateOf(await r.json(), true), src.name);
        } catch (e) { console.warn(src.name + " ratings lỗi:", e); }
      }
      for (let i = 0; i < queries.length; i++) {
        try {
          const s = await src.search(queries[i]);
          const hit = src.items(s).find((x) => {
            const a = normTitle(x.name), b = normTitle(x.origin_name);
            return titles.indexOf(a) >= 0 || titles.indexOf(b) >= 0;
          });
          if (!hit || !hit.slug) continue;
          const r = await fetchWithTimeout(src.detail(hit.slug), 8000);
          if (!r.ok) continue;
          merge(rateOf(await r.json()), src.name);
        } catch (e) { console.warn(src.name + " ratings search lỗi:", e); }
      }
      if (got.tmdbId && got.tmdbScore && got.imdbId && got.imdbScore) break;
    }
    if ((!got.imdbId || !got.imdbScore) && titles.length) {
      try {
        const hit = opts && opts.fast
          ? await omdbLookupFast(m.titleEn, m.title, m.year)
          : await omdbLookup(m.titleEn, m.title, m.year, true);
        if (hit) { if (!got.imdbId) got.imdbId = hit.imdbId; if (!got.imdbScore) got.imdbScore = hit.rating; }
      } catch (e) { console.warn("OMDb ratings lỗi:", e); }
    }
    if (got.tmdbId && !got.tmdbScore) {
      const score = await fetchTmdbScore(got.tmdbId);
      if (score) got.tmdbScore = score;
    }
    delete got._sources;
    return Object.keys(got).length ? got : null;
  }

  async function fetchTmdbScore(tmdbId) {
    let key = ""; try { key = localStorage.getItem("np_tmdb_key") || ""; } catch (e) {}
    const mm = key && String(tmdbId || "").match(/^(tv|movie)(\d+)$/i);
    if (!mm) return "";
    try {
      const url = `https://api.themoviedb.org/3/${mm[1]}/${mm[2]}?language=vi-VN${key.length > 40 ? "" : "&api_key=" + encodeURIComponent(key)}`;
      const r = await fetch(url, { headers: key.length > 40 ? { Authorization: "Bearer " + key } : {} });
      if (!r.ok) return "";
      const d = await r.json(), v = parseFloat(d.vote_average);
      return v > 0 ? v.toFixed(1) : "";
    } catch (e) { return ""; }
  }

  /** Chạy lại TMDB/IMDb cho toàn bộ thư viện — ghi thẳng extra lên Supabase. */
  let ratingRunning = false;
  async function admFillRatings() {
    if (ratingRunning) return;
    ratingRunning = true;
    const btn = g("adm-rating-btn"), st = g("adm-rating-status");
    const list = (typeof MOVIES !== "undefined" ? MOVIES : []).slice();
    let ok = 0, kept = 0, miss = 0, fail = 0;
    const patchOne = async (m) => {
      try {
        const got = await fetchApiRatings(m, { fast: true });
        const next = Object.assign({}, m.extra || {});
        let changed = false;
        if (got) ["tmdbId", "tmdbScore", "imdbId", "imdbScore"].forEach((k) => {
          if (got[k] && String(next[k] || "") !== String(got[k])) { next[k] = got[k]; changed = true; }
        });
        if (changed) {
          const r = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?id=eq.${m.id}`, { method: "PATCH", headers: SB_HEADERS, body: JSON.stringify({ extra: next }) });
          if (!r.ok) throw new Error(await r.text());
          m.extra = next;
          return { ok: 1 };
        }
        return got ? { kept: 1 } : { miss: 1 };
      } catch (e) { console.warn("Lưu ratings lỗi", m.id, e); return { fail: 1 }; }
    };
    try {
      const BATCH = 6;
      for (let i = 0; i < list.length; i += BATCH) {
        const batch = list.slice(i, i + BATCH);
        if (st) st.textContent = `⏳ ${Math.min(i + BATCH, list.length)}/${list.length} — ${batch[batch.length - 1].title}`;
        const rs = await Promise.all(batch.map(patchOne));
        rs.forEach((r) => { ok += r.ok || 0; kept += r.kept || 0; miss += r.miss || 0; fail += r.fail || 0; });
        await new Promise((res) => setTimeout(res, 60));
      }
      toast(`✅ Xong TMDB/IMDb: cập nhật ${ok}, giữ nguyên ${kept}, không tìm thấy ${miss}, lỗi ${fail}`);
    } finally {
      ratingRunning = false;
      if (st) st.textContent = `✅ Xong — cập nhật ${ok}, giữ nguyên ${kept}, không tìm thấy ${miss}, lỗi ${fail}.`;
      if (btn) btn.disabled = false;
    }
  }

  /** Chỉ lấp điểm còn thiếu cho phim đã có ID — thử lại cả 3 SV + OMDb/TMDB. */
  let scoreRunning = false;
  async function admFillMissingScores() {
    if (scoreRunning) return;
    scoreRunning = true;
    const btn = g("adm-score-btn"), st = g("adm-score-status");
    const list = (typeof MOVIES !== "undefined" ? MOVIES : []).filter((m) => {
      const e = m.extra || {};
      return (e.tmdbId || e.imdbId) && (!e.tmdbScore || !e.imdbScore);
    });
    let ok = 0, miss = 0, fail = 0;
    const patchOne = async (m) => {
      try {
        const got = await fetchApiRatings(m, { fast: true });
        if (!got) return { miss: 1 };
        const next = Object.assign({}, m.extra || {});
        let changed = false;
        if (!next.tmdbScore && got.tmdbScore) { next.tmdbScore = got.tmdbScore; changed = true; }
        if (!next.imdbScore && got.imdbScore) { next.imdbScore = got.imdbScore; changed = true; }
        if (!changed) return { miss: 1 };
        const r = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?id=eq.${m.id}`, { method: "PATCH", headers: SB_HEADERS, body: JSON.stringify({ extra: next }) });
        if (!r.ok) throw new Error(await r.text());
        m.extra = next;
        return { ok: 1 };
      } catch (e) { console.warn("Lưu score lỗi", m.id, e); return { fail: 1 }; }
    };
    try {
      const BATCH = 6;
      for (let i = 0; i < list.length; i += BATCH) {
        const batch = list.slice(i, i + BATCH);
        if (st) st.textContent = `⏳ ${Math.min(i + BATCH, list.length)}/${list.length} — ${batch[batch.length - 1].title}`;
        const rs = await Promise.all(batch.map(patchOne));
        rs.forEach((r) => { ok += r.ok || 0; miss += r.miss || 0; fail += r.fail || 0; });
        await new Promise((res) => setTimeout(res, 60));
      }
      toast(`✅ Xong điểm: lấy thêm ${ok}, 3 SV vẫn trống điểm ${miss}, lỗi ${fail}`);
    } finally {
      scoreRunning = false;
      if (st) st.textContent = `✅ Xong điểm — lấy thêm ${ok}, vẫn trống ${miss}, lỗi ${fail}.`;
      if (btn) btn.disabled = false;
    }
  }

  /** Soát lại IMDb ID đã lưu: xóa khi ID trỏ tới tập/phim lẻ sai năm của phim có Part/Season. */
  async function admAuditImdb() {
    const list = (typeof MOVIES !== "undefined" ? MOVIES : []).filter((m) => m.extra && m.extra.imdbId);
    const cleared = [];
    const check = async (m) => {
      const id = m.extra.imdbId;
      try {
        const j = await omdbApi("i=" + encodeURIComponent(id));
        if (!j || j.Response !== "True") return;
        const hasSeason = /\b(season|phần|part|ss|pt|mùa)\s*\d{1,2}\b/i.test(String(m.title || "") + " " + String(m.titleEn || ""));
        if (j.Type !== "episode" && !(hasSeason && j.Type === "movie" && !_omdbYearOk(j.Year, m.year))) return;
        const next = Object.assign({}, m.extra, { imdbId: "", imdbScore: "" });
        const r = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?id=eq.${m.id}`, { method: "PATCH", headers: SB_HEADERS, body: JSON.stringify({ extra: next }) });
        if (!r.ok) throw new Error(await r.text());
        m.extra = next;
        cleared.push({ id: m.id, title: m.title, oldImdb: id, omdbYear: j.Year, type: j.Type });
      } catch (e) { console.warn("Audit IMDb lỗi", m.id, e); }
    };
    for (let i = 0; i < list.length; i += 8) await Promise.all(list.slice(i, i + 8).map(check));
    toast(`✅ Kiểm tra IMDb: xóa ${cleared.length} giá trị sai`);
    return cleared;
  }

  /** Nút trong trình soạn thảo: lấy lại ID/điểm mà không lưu Supabase. */
  async function edFillRatingsFromApi() {
    const f = ED.f || {};
    if (!String(f.title || "").trim()) { toast("❗ Nhập tên phim trước"); return; }
    const base = (ED.id != null && MOVIES.find((x) => String(x.id) === String(ED.id))) || {};
    toast("⏳ Đang lấy TMDB/IMDb cho phim này...");
    const got = await fetchApiRatings({
      title: f.title, titleEn: f.titleEn, year: f.year,
      extra: Object.assign({}, base.extra || {}, { slug: f.slug || (base.extra && base.extra.slug) }),
      ophim_slug: base.ophim_slug,
    });
    if (!got) { toast("❌ Không tìm thấy TMDB/IMDb khớp tên"); return; }
    Object.keys(got).forEach((k) => { f[k] = got[k]; setv("ed-" + k, got[k]); });
    toast("✅ Đã lấy: " + Object.keys(got).join(", ") + " — nhớ bấm Lưu");
  }

  /** Admin để trống thì tự lấy movie.time — chỉ điền vào form, user bấm Lưu mới ghi Supabase. */
  async function edFillDurationFromApi(force) {
    const f = ED.f || {};
    if (!force && durMinutes(f.duration)) return false;
    if (!force && ED._durTried) return false;
    ED._durTried = true;
    const base = (ED.id != null && MOVIES.find((x) => String(x.id) === String(ED.id))) || {};
    const got = await fetchApiDuration({
      title: f.title, titleEn: f.titleEn,
      extra: Object.assign({}, base.extra || {}, { slug: f.slug || (base.extra && base.extra.slug) }),
      ophim_slug: base.ophim_slug,
    });
    if (!got) return false;
    f.duration = got.minutes;
    setv("ed-duration", got.minutes);
    const hint = g("ed-duration-hint");
    if (hint) hint.textContent = `✅ Đã lấy ${got.minutes} phút từ ${got.source} (${got.slug}) — bấm Lưu để ghi vào Supabase.`;
    return true;
  }

  async function edOpen(id) {
    if (id != null) {
      const m = MOVIES.find((x) => String(x.id) === String(id));
      if (!m) { toast("❌ Không tìm thấy phim"); return; }
      if (m._epLoaded === false) {
        toast("⏳ Đang tải dữ liệu phim...");
        await ensureEpisodes(m);
        if (m._epLoaded === false) { toast("❌ Chưa tải được danh sách tập, vui lòng thử lại"); return; }
      }
      ED.id = m.id; ED.f = edFromMovie(m); ED.rows = edRowsFrom(m);
      ED.slugAuto = !(m.extra && m.extra.slug) || m.extra.slug === _slug(m.title);
    } else {
      ED.id = null; ED.f = edBlank(); ED.rows = []; ED.slugAuto = true;
    }
    Object.assign(ED, { sv: 1, page: 0, q: "", flt: "", tab: "thumb", missing: [], _durTried: false });
    ADM_PAGES.editor[1] = id != null ? "Sửa phim" : "Thêm phim mới";
    admGo("editor");
    edRender();
    if (id != null && !durMinutes(ED.f.duration)) {
      edFillDurationFromApi().then((ok) => {
        if (ok) toast("⏱️ Đã lấy thời lượng từ API — nhớ bấm Lưu");
      });
    }
  }

  /* ---------- Giao diện ---------- */
  const L = (t) => `<label class="ed-l">${t}</label>`;
  const idOf = (k) => "ed-" + k.replace(/\./g, "-");
  const inp = (k, ph, type, extra) => `<input class="form-input" id="${idOf(k)}" data-k="${k}" type="${type || "text"}" placeholder="${esc(ph || "")}" value="${esc(k.indexOf(".") > 0 ? ED.f[k.split(".")[0]][+k.split(".")[1]] : ED.f[k])}" ${extra || ""}>`;
  const opts = (arr, sel) => arr.map((x) => {
    const v = Array.isArray(x) ? x[0] : x, l = Array.isArray(x) ? x[1] : x;
    const on = Array.isArray(sel) ? sel.includes(v) : String(sel) === String(v);
    return `<option value="${esc(v)}"${on ? " selected" : ""}>${esc(l)}</option>`;
  }).join("");
  const countryList = () => [...(g("u-country")?.options || [])].filter((o) => o.value).map((o) => [o.value, o.textContent]);
  const yearList = () => { const a = [], y = new Date().getFullYear() + 1; for (let i = y; i >= 1950; i--) a.push(String(i)); return a; };

  function prevInner(k) {
    const u = ED.f[k];
    return u ? `<img src="${esc(u)}" referrerpolicy="no-referrer" alt="" onerror="this.style.opacity=.25">` : `<span>🖼 Kéo thả hoặc bấm để chọn ảnh</span>`;
  }
  function prevBox(k, cls) {
    return `<div class="ed-prev ${cls}" id="ed-prev-${k}" onclick="g_edFile('${k}')" ondragover="event.preventDefault()" ondrop="edDrop(event,'${k}')">${prevInner(k)}</div>
      <input type="file" accept="image/*" hidden id="ed-file-${k}" onchange="edUpload(this.files[0],'${k}');this.value=''">`;
  }

  function edRender() {
    const root = g("bd-editor");
    if (!root) return;
    const f = ED.f, isNew = ED.id == null;
    // Thể loại / ngôn ngữ lấy theo danh sách web; vẫn giữ giá trị cũ nếu phim đang dùng mã cũ.
    const genreOpts = GENRE_WEB.map(([c, l]) => [c, l]);
    (f.genres || []).forEach((c) => { if (!genreOpts.some((o) => o[0] === c)) genreOpts.push([c, GENRE_MAP[c] || c]); });
    const subOpts = [["Vietsub", "Phụ đề (PD)"], ["Thuyết minh", "Thuyết minh (TM)"], ["Lồng tiếng", "Lồng tiếng (LT)"], ["Thuyết minh + Vietsub", "TM + Phụ đề"], ["Lồng tiếng + Vietsub", "LT + Phụ đề"], ["Raw", "Raw"]];
    if (f.sub && !subOpts.some((o) => o[0] === f.sub)) subOpts.push([f.sub, f.sub]);
    if (!ED.bound) {
      ED.bound = true;
      root.addEventListener("input", edOnInput);
      root.addEventListener("change", edOnInput);
    }
    const im = ED.impFilter;
    const impSourceOpts = [["all", "Tổng hợp 3 nguồn"], ["nc", "NguonC (SV1)"], ["kk", "KKPhim (SV2)"], ["vp", "VodPhim (SV3)"]];
    const impCountryOpts = [["", "Mọi quốc gia"], ...COUNTRY_WEB.map(([c, n]) => [c, n])];
    const impYearOpts = [["", "Mọi năm"], ...yearList().slice(0, 45).map((y) => [y, y])];
    const impTypeOpts = [["", "Mọi loại"], ["single", "Phim lẻ"], ["series", "Phim bộ"]];
    root.innerHTML = `<div id="ed-root">
      <div class="ed-top">
        <button class="ed-back" onclick="edBack()" title="Quay lại danh sách">←</button>
        <div><h1>${isNew ? "Thêm phim mới" : "Sửa phim"}</h1><div class="hd-sub">${isNew ? "Điền thông tin chi tiết cho phim" : "ID #" + esc(ED.id) + " · " + esc(f.title)}</div></div>
        <div class="ed-acts">
          <button class="ed-draft" onclick="edSave(false)">Lưu Nháp<small>Ctrl + D</small></button>
          <button class="ed-pub" onclick="edSave(true)">✓ Xuất Bản<small>Ctrl + S</small></button>
        </div>
      </div>
      <div id="ed-hint"></div>

      <div class="ed-card">
        <h3>🔍 Import nhanh từ nguồn phim</h3>
        <div class="ed-tb">
          <input type="text" id="ed-top-kw" placeholder="Tên phim tiếng Việt hoặc tên gốc (bỏ trống = dùng tiêu đề bên dưới)..." onkeydown="if(event.key==='Enter')edSearchSrc(g_v('ed-top-src'),'full','ed-cands-top',this.value)">
          <select id="ed-top-src" title="Nguồn tìm kiếm">${opts(impSourceOpts, im.source)}</select>
          <button class="btn-a" onclick="edSearchSrc(g_v('ed-top-src'),'full','ed-cands-top',g_v('ed-top-kw'))">🔍 Tìm &amp; Import</button>
        </div>
        <div class="ed-tb ed-filter">
          <select id="ed-filter-country" title="Lọc theo quốc gia">${opts(impCountryOpts, im.country)}</select>
          <select id="ed-filter-year" title="Khớp đúng năm sản xuất">${opts(impYearOpts, im.year)}</select>
          <select id="ed-filter-type" title="Loại phim">${opts(impTypeOpts, im.type)}</select>
          <label class="ed-chk" title="Chỉ giữ phim đã tra detail và khớp tên + năm + phần + quốc gia"><input type="checkbox" id="ed-filter-verified" ${im.verified ? "checked" : ""}> Chỉ kết quả khớp chắc</label>
        </div>
        <div class="ed-sub" style="margin-top:2px">Tổng hợp NguonC / KKPhim / VodPhim. Mỗi kết quả được tra detail theo đúng nguồn để hiện năm, quốc gia, loại phim và điểm khớp. Import tự điền: thể loại / quốc gia / ngôn ngữ, thời lượng, chất lượng (4K/HD), TMDB / IMDb và nhóm phần phim.</div>
        <div class="ophim-results" id="ed-cands-top"></div>
      </div>

      <div class="ed-grid">
      <div class="ed-main">
        <div class="ed-card">
          <h3>Thông Tin Cơ Bản</h3>
          ${L("Tiêu đề phim *")}${inp("title", "Tên tiếng Việt")}
          ${L("Tên gốc (Tiếng Anh/Gốc)")}${inp("titleEn", "Original title")}
          ${L("Đường dẫn tĩnh (URL Slug)")}${inp("slug", "tu-dong-tao-tu-tieu-de")}
          ${L("Mô tả / Tóm tắt nội dung")}<textarea class="form-input" data-k="desc" rows="5" style="min-height:110px">${esc(f.desc)}</textarea>
        </div>

        <div class="ed-card">
          <h3>Thông tin bổ sung</h3>
          <div class="ed-r2" style="align-items:end">
            <div>${L("Trạng thái video")}<select class="form-input" data-k="status">${opts(STATUSES, f.status)}</select></div>
            <div style="display:flex;gap:18px;padding-bottom:9px">
              <label class="ed-chk"><input type="checkbox" data-k="theater" ${f.theater ? "checked" : ""}> Chiếu rạp</label>
              <label class="ed-chk"><input type="checkbox" data-k="featured" ${f.featured ? "checked" : ""}> Phim nổi bật</label>
            </div>
          </div>
          ${L("Trailer URL (YouTube, embed...)")}${inp("trailer", "https://www.youtube.com/embed/...")}
          ${L("Mã video")}${inp("videoCode", "Video code")}
          <div class="ed-r2">
            <div>${L("Thời gian trung bình (phút)")}${inp("duration", "0", "number", 'min="0"')}<div class="ed-sub" id="ed-duration-hint" style="margin-top:4px">Tự lấy từ KKPhim → NguonC → VodPhim nếu trống. <button type="button" class="btn-s" onclick="edFillDurationFromApi(true)">↻ Lấy lại</button></div></div>
            <div>${L("Số lượng tập phim (tổng)")}${inp("totalEp", "VD: 24", "number", 'min="0"')}</div>
          </div>
          ${L("Tập hiện tại")}${inp("currentEp", "VD: 8", "number", 'min="0"')}
          ${L("Thông báo phim")}${inp("notice", "VD: Lịch chiếu 20h tối thứ 7 hàng tuần")}
        </div>

        <div class="ed-card">
          <h3>Phần phim liên quan <span class="ed-rel-acts"><button class="btn-s" onclick="edSuggest()">Gợi ý thông minh</button><button class="btn-s" onclick="edGroupNameFix()">Đổi về tên gốc</button></span></h3>
          <div class="ed-sub">Tự nhận diện các phần dù tên khác nhau (cùng TMDB ID / IMDb / slug gốc + season + quốc gia). Tên nhóm dùng tên gốc (titleEn/origin_name), không dùng tên Việt đã dịch.</div>
          <div class="ed-r2" style="grid-template-columns:2fr 1fr">
            <div>${L("Tên nhóm")}${inp("seriesGroup", 'VD: "Avengers"')}</div>
            <div>${L("Số phần")}${inp("partNumber", "Tự động", "number", 'min="1" max="99"')}</div>
          </div>
          <div id="ed-rel" style="margin-top:10px"></div>
        </div>

        <div class="ed-card">
          <h3>Lịch chiếu &amp; Mã đánh giá</h3>
          <div class="ed-tb">
            <input type="text" id="ed-sh-date" placeholder="Ngày chiếu" onfocus="this.type='date'" style="max-width:170px;flex:none">
            <input type="text" id="ed-sh-time" placeholder="Giờ chiếu" onfocus="this.type='time'" style="max-width:120px;flex:none">
            <button class="btn-a" onclick="edShowAdd()">+ Thêm</button>
          </div>
          <div id="ed-shows" style="margin-bottom:6px"></div>
          <div class="ed-r2">
            <div>${L("TMDB ID")}${inp("tmdbId", "tv314198 hoặc movie12345")}</div>
            <div>${L("IMDB ID")}${inp("imdbId", "tt1234567")}</div>
            <div>${L("Điểm TMDB")}${inp("tmdbScore", "0", "number", 'min="0" max="10" step="0.1"')}</div>
            <div>${L("Điểm IMDB")}${inp("imdbScore", "0", "number", 'min="0" max="10" step="0.1"')}</div>
          </div>
          <div style="margin-top:10px"><button class="btn-s" onclick="edTmdb()">⬇ Lấy dữ liệu từ TMDB (điểm, diễn viên, đạo diễn...)</button> <button class="btn-s" onclick="edOmdb()">⭐ Lấy điểm IMDb (OMDb)</button> <button class="btn-s" onclick="edFillRatingsFromApi()">↻ Lấy lại TMDB/IMDb từ API</button></div>
        </div>

        <div class="ed-card">
          <h3>Phân loại</h3>
          <div class="ed-r4">
            <div>${L("Thể loại")}<select class="form-input ed-multi" multiple data-k="genres">${opts(genreOpts, f.genres)}</select></div>
            <div>${L("Quốc gia")}<select class="form-input ed-multi" multiple data-k="countries">${opts(countryList(), f.countries)}</select></div>
            <div>
              ${L("Kiểu phim")}<select class="form-input" data-k="type">${opts([["series", "Series (Phim bộ)"], ["movie", "Movie (Phim lẻ)"]], f.type)}</select>
              ${L("Năm phát hành")}<select class="form-input" data-k="year">${opts(yearList(), f.year)}${f.year && !yearList().includes(String(f.year)) ? `<option selected>${esc(f.year)}</option>` : ""}</select>
              ${L("Ngôn ngữ / Phụ đề")}<select class="form-input" data-k="sub">${opts(subOpts, f.sub)}</select>
              ${L("Chất lượng (badge trên thẻ phim)")}<select class="form-input" data-k="quality">${opts([["", "Tự động"], "4K", "HD"], f.quality)}</select>
            </div>
          </div>
          <div class="ed-sub" style="margin:8px 0 0">Thể loại / Quốc gia / Ngôn ngữ theo danh sách chuẩn trên web phim (đồng bộ ở trang Danh mục). Giữ Ctrl/Cmd để chọn nhiều. “Chất lượng” là badge trên thẻ phim; để Tự động thì web tự suy theo nguồn.</div>
        </div>

        <div class="ed-card">
          <h3>Diễn Viên &amp; Đạo Diễn</h3>
          ${L("Diễn Viên <small>(ngăn cách bằng dấu phẩy)</small>")}${inp("cast", "Jin Xianzheng, Meng Lu, ...")}
          ${L("Đạo Diễn <small>(ngăn cách bằng dấu phẩy)</small>")}${inp("director", "Park Chan Wook, Bong Joon Ho...")}
        </div>

        <div class="ed-card">
          <h3>Thông tin SEO &amp; Thẻ (Tags)</h3>
          ${L("Tiêu đề SEO (H1/Title)")}${inp("seoTitle", "Tiêu đề chuẩn SEO...")}
          ${L("Meta Description (Mô tả tìm kiếm)")}<textarea class="form-input" data-k="metaDesc" rows="3">${esc(f.metaDesc)}</textarea>
          ${L("Thẻ Tags <small>(ngăn cách bằng dấu phẩy)</small>")}${inp("tags", "phim hay, phim 2026...")}
        </div>

        <div class="ed-card">
          <h3>🎞️ Nguồn video &amp; Danh sách tập</h3>
          <div id="ed-eps"></div>
        </div>
      </div>

      <div class="ed-side">
        <div class="ed-card">
          <h3>Hình ảnh Video</h3>
          <div class="ed-tabs"><button id="ed-tab-thumb" class="on" onclick="edTab('thumb')">Thumb &amp; Poster</button><button id="ed-tab-slider" onclick="edTab('slider')">Slider trang nổi bật</button></div>
          <div id="ed-pane-thumb">
            <div class="ed-ib">${L("Ảnh Thumb (Ngang) — dùng làm ảnh nền")}${prevBox("thumb", "t")}${L("Hoặc dùng URL ảnh <small>(Sẽ ưu tiên URL nếu không có Upload)</small>")}${inp("thumb", "https://...")}</div>
            <div class="ed-ib">${L("Ảnh Poster (Dọc)")}${prevBox("poster", "p")}${L("Link Poster <small>(Ưu tiên nếu không Upload)</small>")}${inp("poster", "https://...")}</div>
          </div>
          <div id="ed-pane-slider" style="display:none">
            <div class="ed-ib">${L("Logo tên phim (ảnh PNG/WebP nền trong suốt)")}${prevBox("logo", "l")}${inp("logo", "https://... (để trống = hiện tên chữ)")}</div>
            <div class="ed-ib">${L("Ảnh slider riêng (tùy chọn)")}${prevBox("slider", "t")}${inp("slider", "https://...")}</div>
          </div>
        </div>
        <div class="ed-card">
          <h3>Lượt Tương Tác (Ảo/Thật)</h3>
          ${L("Lượt Xem (Views)")}${inp("views", "0", "number", 'min="0"')}
          ${L("Lượt Thích (Likes)")}${inp("likes", "0", "number", 'min="0"')}
          ${L("Lượt Không Thích (Dislikes)")}${inp("dislikes", "0", "number", 'min="0"')}
        </div>
        <div class="ed-card">
          <h3>Trạng thái phát hành</h3>
          <label class="ed-chk" style="display:flex;margin-bottom:8px"><input type="radio" name="ed-pub" data-k="published" value="1" ${f.published ? "checked" : ""}> Công khai (Hiển thị)</label>
          <label class="ed-chk" style="display:flex"><input type="radio" name="ed-pub" data-k="published" value="0" ${f.published ? "" : "checked"}> Bản nháp (Ẩn)</label>
        </div>
      </div>
      </div>
    </div>`;
    edRenderEps(); edRenderRel(); edRenderShows(); edHint();
  }

  /* ---------- Xử lý nhập liệu (ủy quyền sự kiện) ---------- */
  function edOnInput(ev) {
    const t = ev.target;
    const fid = t.id || "";
    if (fid === "ed-top-src" || fid.indexOf("ed-filter-") === 0) {
      const key = fid === "ed-top-src" ? "source" : fid.slice("ed-filter-".length);
      ED.impFilter[key] = t.type === "checkbox" ? t.checked : String(t.value || "").trim();
      return;
    }
    if (t.dataset && t.dataset.ei !== undefined) {
      const r = ED.rows[+t.dataset.ei]; if (!r) return;
      const fld = t.dataset.ef;
      // Ưu tiên server ghi trên chính input: tránh ghi nhầm tab nếu ED.sv đổi
      // giữa lúc render và lúc nhập.
      const n = t.dataset.sv !== undefined ? +t.dataset.sv : ED.sv - 1;
      if (["link", "m3u8", "dub", "m3u8Dub"].indexOf(fld) >= 0) r.s[n][fld] = t.value.trim();
      else r[fld] = fld === "name" ? t.value : t.value.trim();
      edCounts();
      return;
    }
    const k = t.dataset && t.dataset.k;
    if (!k) return;
    let v;
    if (t.type === "checkbox") v = t.checked;
    else if (t.type === "radio") { if (!t.checked) return; v = t.value === "1"; }
    else if (t.multiple) v = [...t.selectedOptions].map((o) => o.value);
    else v = t.value;
    if (k.indexOf(".") > 0) { const [a, i] = k.split("."); ED.f[a][+i] = typeof v === "string" ? v.trim() : v; return; }
    ED.f[k] = v;
    if (k === "title" && ED.slugAuto) { ED.f.slug = _slug(v); setv("ed-slug", ED.f.slug); }
    if (k === "slug") ED.slugAuto = false;
    if (k === "type") edRenderEps();
    if (k === "poster" || k === "thumb" || k === "logo" || k === "slider") edPrev(k);
    if (k === "seriesGroup") edRenderRel();
  }

  function edPrev(k) { const b = g("ed-prev-" + k); if (b) b.innerHTML = prevInner(k); }
  function edTab(t) {
    ED.tab = t;
    g("ed-pane-thumb").style.display = t === "thumb" ? "" : "none";
    g("ed-pane-slider").style.display = t === "slider" ? "" : "none";
    g("ed-tab-thumb").classList.toggle("on", t === "thumb");
    g("ed-tab-slider").classList.toggle("on", t === "slider");
  }
  async function edUpload(file, k) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { toast("❗ Chỉ nhận file ảnh"); return; }
    toast("⏳ Đang upload ảnh...");
    const folder = k === "poster" ? "posters" : k === "logo" ? "logos" : "backdrops";
    const kind = k === "poster" ? "poster" : k === "logo" ? "logo" : "backdrop";
    try {
      const { url, embedded } = await uploadOrEmbed(file, folder, kind);
      ED.f[k] = url; setv("ed-" + k, url); edPrev(k);
      toast(embedded ? _EMBED_WARN : "✅ Upload ảnh thành công!");
    } catch (e) { toast("❌ Upload thất bại: " + e.message + ". Có thể dán link URL thay thế."); }
  }
  function edDrop(ev, k) { ev.preventDefault(); const f = ev.dataTransfer.files[0]; if (f) edUpload(f, k); }

  /* ---------- Phần phim liên quan ---------- */
  function edSibs() {
    const gn = String(ED.f.seriesGroup || "").trim().toLowerCase();
    if (!gn) return [];
    const myKeys = _filmIdentityKeys([ED.f.title, ED.f.titleEn]);
    return MOVIES.filter((m) => {
      if (!m.seriesGroup || m.seriesGroup.trim().toLowerCase() !== gn || String(m.id) === String(ED.id)) return false;
      // Phim mới import chưa có id: vẫn không tự hiện chính nó trong danh sách phần khác.
      return !myKeys.some((k) => _filmIdentityKeys([m.title, m.titleEn]).indexOf(k) >= 0);
    }).sort((a, b) => (a.partNumber || 0) - (b.partNumber || 0));
  }
  function edRenderRel(extraHtml) {
    const box = g("ed-rel"); if (!box) return;
    const sibs = edSibs();
    if (!String(ED.f.seriesGroup || "").trim()) { box.innerHTML = extraHtml || '<div style="font-size:11.5px;color:var(--muted)">Chưa có nhóm. Nhập tên nhóm hoặc bấm “Gợi ý từ thư viện”.</div>'; return; }
    const next = sibs.length + 1;
    if (!ED.f.partNumber) { ED.f.partNumber = next; setv("ed-partNumber", next); }
    box.innerHTML = (sibs.length
      ? '<div style="font-size:11px;color:var(--muted);margin-bottom:5px">Các phần khác trong nhóm:</div>' + sibs.map((s) => `<span class="ed-chip go" onclick="edOpen(${s.id})">🎬 Phần ${esc(s.partNumber || "?")} — ${esc(s.title)}</span>`).join("")
      : '<div class="ed-chip o">✨ Nhóm mới — chưa có phần nào khác</div>') + (extraHtml || "");
  }
  function edSuggest() {
    // Không chỉ so tên: dùng cả TMDB ID / IMDb / slug gốc / season / năm / quốc gia
    // và cả các phim vừa import nhưng chưa kịp lưu.
    const matches = _findSeriesMatches(ED.f, { pool: MOVIES.concat(_seriesDraftLoad()) });
    ED.sug = matches;
    if (!matches.length) {
      edRenderRel('<div style="font-size:11.5px;color:var(--muted);margin-top:6px">Không tìm thấy phần nào khớp. Có thể nhập thủ công ô <b>Tên nhóm</b> để gộp về sau.</div>');
      toast("ℹ️ Không thấy phần nào tương tự trong thư viện"); return;
    }
    edRenderRel('<div style="font-size:11px;color:var(--muted);margin:8px 0 5px">Gợi ý phần liên quan — bấm để gộp vào cùng nhóm (kể cả khi tên khác nhau):</div>' +
      matches.slice(0, 8).map((x, i) => {
        const m = x.movie, p = _seriesPartOf(m);
        return `<span class="ed-chip o go ed-sug" onclick="edJoinMatch(${i})" title="${esc(x.reason)}">＋ ${esc(m.title)}${p ? " · P" + p : ""}<small>${esc(x.reason)} · ${Math.round(x.score)}</small></span>`;
      }).join(""));
  }

  /** Gộp phim đang sửa với một phim khác (đã lưu hoặc vừa import trong phiên này). */
  async function edJoinMovie(m) {
    if (!m) return;
    const name = _seriesOriginalName(ED.f) || _seriesOriginalName(m) || String(m.seriesGroup || m.title).trim();
    let theirPart = parseInt(m.partNumber) || _seriesPartOf(m) || 0;
    let myPart = parseInt(ED.f.partNumber) || _seriesPartOf(ED.f) || 0;
    if (!myPart && !theirPart) { theirPart = 1; myPart = 2; }
    else if (!myPart) myPart = theirPart === 1 ? 2 : theirPart + 1;
    else if (!theirPart) theirPart = myPart === 1 ? 2 : myPart - 1;
    else if (myPart === theirPart) {
      const next = theirPart + 1;
      if (!confirm("Hai phim đang cùng số phần " + theirPart + ". Gán phim hiện tại thành Phần " + next + "?")) return;
      myPart = next;
    }
    const patch = { seriesGroup: name, partNumber: theirPart };
    if (!m.seriesGroup || !m.partNumber) {
      if (m.id != null) {
        try {
          const r = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?id=eq.${m.id}`, { method: "PATCH", headers: SB_HEADERS, body: JSON.stringify({ series_group: name, part_number: theirPart }) });
          if (!r.ok) throw new Error(await r.text());
          Object.assign(m, patch);
          const lib = MOVIES.find((x) => String(x.id) === String(m.id)); if (lib) Object.assign(lib, patch);
        } catch (e) { toast("❌ Không cập nhật được phim kia: " + e.message); return; }
      } else {
        _seriesDraftUpdate(m, patch); Object.assign(m, patch);
      }
    }
    ED.f.seriesGroup = name; ED.f.partNumber = myPart;
    setv("ed-seriesGroup", name); setv("ed-partNumber", myPart);
    edRenderRel();
    toast("✅ Đã gộp vào nhóm “" + name + "” — phần này là Phần " + myPart);
  }
  function edJoinMatch(i) { return edJoinMovie(ED.sug[i] && ED.sug[i].movie); }
  function edJoin(id) { return edJoinMovie(MOVIES.find((x) => String(x.id) === String(id))); }

  /** Đổi tên cả nhóm về tên gốc (titleEn), kể cả các phần đã lưu ở Supabase. */
  async function edGroupNameFix() {
    const oldName = String(ED.f.seriesGroup || "").trim();
    if (!oldName) { toast("❗ Chưa có tên nhóm để đổi"); return; }
    const pool = MOVIES.filter((m) => String(m.seriesGroup || "").trim().toLowerCase() === oldName.toLowerCase());
    // Chọn tên gốc được nhiều phần trong nhóm dùng nhất; tên trùng nhóm hiện tại chỉ là tiêu chí hòa.
    const counts = {};
    [ED.f].concat(pool).forEach((m) => { const n = _seriesOriginalName(m); if (n) counts[n] = (counts[n] || 0) + 1; });
    const norm = (s) => normalizeStr(String(s || "")).replace(/[^a-z0-9]/g, "");
    const same = (s) => norm(s) === norm(oldName);
    const original = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || (same(b) ? 1 : 0) - (same(a) ? 1 : 0) || b.length - a.length)[0] || oldName;
    if (original === oldName) { toast("✅ Tên nhóm đã là tên gốc"); return; }
    const total = pool.length + (pool.some((m) => String(m.id) === String(ED.id)) ? 0 : 1);
    if (!confirm(`Đổi tên nhóm “${oldName}” thành “${original}” cho ${total} phim?`)) return;
    const variants = [...new Set(pool.map((m) => String(m.seriesGroup || "").trim()).filter(Boolean))];
    if (variants.indexOf(oldName) < 0) variants.push(oldName);
    try {
      for (const g of variants) {
        const r = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?series_group=eq.${encodeURIComponent(g)}`,
          { method: "PATCH", headers: SB_HEADERS, body: JSON.stringify({ series_group: original }) });
        if (!r.ok) throw new Error(await r.text());
      }
      pool.forEach((m) => { m.seriesGroup = original; });
      _seriesDraftRenameGroup(oldName, original);
      ED.f.seriesGroup = original; setv("ed-seriesGroup", original);
      edRenderRel(); toast("✅ Đã đổi tên nhóm thành “" + original + "” (" + total + " phim)");
    } catch (e) { toast("❌ Đổi tên nhóm thất bại: " + e.message); }
  }

  /* ---------- Lịch chiếu ---------- */
  function edRenderShows() {
    const b = g("ed-shows"); if (!b) return;
    b.innerHTML = ED.f.shows.length
      ? ED.f.shows.map((s, i) => `<span class="ed-chip">🗓 ${esc(s.date)}${s.time ? " · " + esc(s.time) : ""} <b onclick="edShowDel(${i})">✕</b></span>`).join("")
      : '<div style="font-size:11.5px;color:var(--muted)">Chưa có lịch chiếu. Chọn ngày, nhập giờ rồi bấm “Thêm” (thêm được nhiều lịch).</div>';
  }
  function edShowAdd() {
    const d = (g("ed-sh-date").value || "").trim(), t = (g("ed-sh-time").value || "").trim();
    if (!d) { toast("❗ Chọn ngày chiếu"); return; }
    ED.f.shows.push({ date: d, time: t }); edRenderShows();
  }
  function edShowDel(i) { ED.f.shows.splice(i, 1); edRenderShows(); }

  /* ---------- Nguồn video & danh sách tập ---------- */
  function edCountSv(n) { return ED.rows.filter((r) => r.s[n].link || r.s[n].dub).length; }
  function edCounts() { [1, 2, 3].forEach((n) => { const e = g("ed-cnt-" + n); if (e) e.textContent = edCountSv(n - 1); }); }

  function edRenderEps() {
    const box = g("ed-eps"); if (!box) return;
    const f = ED.f;
    if (f.type !== "series") {
      box.innerHTML = `<div class="ed-src3">${[0, 1, 2].map((i) => {
        const s = SRCS[SRC_BY_N[i + 1]], isKk = i === 1, word = isKk ? "M3U8" : "Embed", ph = isKk ? "https://.../index.m3u8" : "https://example.com/player?id=...";
        return `<div><div class="ed-tb" style="margin-bottom:4px"><b style="font-size:12.5px;flex:1">${s.name}</b><button class="btn-s" onclick="edSearchSrc('${SRC_BY_N[i + 1]}','eps','ed-cands')">🔍 Lấy từ ${s.tag}</button></div>
          ${L("Link " + word + " · Vietsub")}${inp("embed." + i, ph)}
          ${L("Link " + word + " · Thuyết minh")}${inp("embedDub." + i, ph)}</div>`;
      }).join("")}</div>
      <div class="ophim-results" id="ed-cands" style="margin-top:10px"></div>
      <div class="ed-tb" style="margin-top:10px"><button class="btn-g" onclick="edAutoAll('')">⚡ Tự khớp cả 3 server theo tên phim</button></div>`;
      return;
    }
    const n = ED.sv - 1, src = SRC_BY_N[ED.sv], linkWord = ED.sv === 2 ? "M3U8" : "Embed";
    box.innerHTML = `
      <div class="ed-st">${[1, 2, 3].map((k) => `<button class="ed-sv${k === ED.sv ? " on" : ""}" onclick="edSv(${k})">${SRCS[SRC_BY_N[k]].name}<span>(<i id="ed-cnt-${k}" style="font-style:normal">${edCountSv(k - 1)}</i>)</span></button>`).join("")}</div>
      <div class="ed-tb">
        <input type="text" id="ed-src-kw" placeholder="Từ khóa tìm ${SRCS[src].tag} (bỏ trống = tên phim)">
        <button class="btn-s" onclick="edSearchSrc('${src}','eps','ed-cands',g_v('ed-src-kw'))">🔍 Lấy từ ${SRCS[src].tag}</button>
        <button class="btn-g" onclick="edAutoAll('')">⚡ Tự khớp cả 3 server</button>
      </div>
      <div class="ophim-results" id="ed-cands" style="margin-bottom:9px"></div>
      <div class="ed-tb">
        <input type="text" placeholder="🔍 Tìm kiếm tập..." value="${esc(ED.q)}" oninput="ED_q(this.value)">
        <select onchange="ED_flt(this.value)">${opts([["", "Tất cả"], ["has", "Đã có link"], ["miss", "Thiếu link"]], ED.flt)}</select>
        <button class="btn-g" onclick="edEpAdd()">+ Thêm tập</button>
        <button class="btn-g" onclick="edEpGen()" title="Tạo đủ số tập theo ô Số lượng tập phim">🔄 Tạo đủ tập</button>
        <button class="btn-g" onclick="edBulkToggle()">📋 Dán hàng loạt</button>
        <button class="btn-d" onclick="edEpClear()">Xóa link server này</button>
      </div>
      <div id="ed-bulk" style="display:none;margin-bottom:10px">
        <div class="ed-tb"><select id="ed-bulk-kind"><option value="link">Link ${linkWord} Vietsub</option><option value="dub">Link ${linkWord} Thuyết minh</option></select><span style="font-size:11.5px;color:var(--muted)">Mỗi dòng 1 link, điền lần lượt từ tập 1 (tự thêm tập nếu thiếu).</span></div>
        <textarea class="form-input" id="ed-bulk-ta" rows="5" placeholder="https://...&#10;https://..."></textarea>
        <button class="btn-a" style="margin-top:7px" onclick="edBulkApply()">Áp dụng</button>
      </div>
      <div class="ed-pager" id="ed-pager"></div>
      <div id="ed-rows"></div>`;
    edRenderRows();
  }

  function edList() {
    const n = ED.sv - 1, q = _nk(ED.q);
    let list = ED.rows.map((r, i) => ({ r, i }));
    if (q) list = list.filter((x) => _nk(x.r.name).includes(q));
    if (ED.flt === "has") list = list.filter((x) => x.r.s[n].link || x.r.s[n].dub);
    if (ED.flt === "miss") list = list.filter((x) => !(x.r.s[n].link || x.r.s[n].dub));
    return list;
  }
  function edRenderRows() {
    const rowsEl = g("ed-rows"), pg = g("ed-pager");
    if (!rowsEl) return;
    const list = edList(), pages = Math.max(1, Math.ceil(list.length / PAGE));
    if (ED.page >= pages) ED.page = pages - 1;
    const slice = list.slice(ED.page * PAGE, ED.page * PAGE + PAGE), n = ED.sv - 1;
    pg.innerHTML = Array.from({ length: pages }, (_, p) => `<button class="ed-pg${p === ED.page ? " on" : ""}" onclick="edPage(${p})">${p * PAGE + 1}-${Math.min(list.length, (p + 1) * PAGE)}</button>`).join("") +
      `<span style="font-size:11px;color:var(--muted);margin-left:auto">Hiển thị ${slice.length}/${list.length} (tổng ${ED.rows.length})</span>`;
    if (!slice.length) { rowsEl.innerHTML = '<div class="empty-t">Chưa có tập nào. Bấm “Lấy từ nguồn”, “Tạo đủ tập” hoặc “+ Thêm tập”.</div>'; return; }
    const linkWord = ED.sv === 2 ? "M3U8" : "Embed";
    rowsEl.innerHTML = `<div class="ed-eph"><span>Tập</span><span>Link ${linkWord} · Vietsub / Thuyết minh</span><span></span></div>` +
      slice.map(({ r, i }) => `<div class="ed-ep">
        <input data-ei="${i}" data-sv="${n}" data-ef="name" value="${esc(r.name)}" placeholder="Tập">
        <div class="ed-links"><input data-ei="${i}" data-sv="${n}" data-ef="link" value="${esc(r.s[n].link)}" placeholder="${linkWord} Vietsub..."><input class="ed-dub" data-ei="${i}" data-sv="${n}" data-ef="dub" value="${esc(r.s[n].dub)}" placeholder="${linkWord} Thuyết minh..."></div>
        <button class="x" onclick="edEpDel(${i})" title="Xóa tập">✕</button></div>`).join("");
  }
  function edSv(k) { ED.sv = k; ED.page = 0; edRenderEps(); }
  function edPage(p) { ED.page = p; edRenderRows(); }
  function edEpAdd() { ED.rows.push(newRow("Tập " + (ED.rows.length + 1))); ED.q = ""; ED.flt = ""; ED.page = Math.floor((ED.rows.length - 1) / PAGE); edRenderEps(); }
  function edEpDel(i) { ED.rows.splice(i, 1); edRenderRows(); edCounts(); }
  function edEpGen() {
    const t = num(ED.f.totalEp);
    if (!t) { toast("❗ Nhập “Số lượng tập phim (tổng)” trước"); return; }
    if (t > 500) { toast("❗ Tối đa 500 tập"); return; }
    const have = new Set(ED.rows.map((r) => _epKey(r.name)));
    for (let i = 1; i <= t; i++) if (!have.has(_epKey("Tập " + i))) ED.rows.push(newRow("Tập " + i));
    edSortRows(); edRenderEps(); toast("✅ Đã đủ " + t + " tập");
  }
  function edEpClear() {
    if (!confirm("Xóa toàn bộ link của " + SRCS[SRC_BY_N[ED.sv]].name + "?")) return;
    ED.rows.forEach((r) => { r.s[ED.sv - 1] = { link: "", m3u8: "", dub: "", m3u8Dub: "" }; });
    edRenderEps();
  }
  function edBulkToggle() { const b = g("ed-bulk"); if (b) b.style.display = b.style.display === "none" ? "block" : "none"; }
  function edBulkApply() {
    const lines = (g("ed-bulk-ta").value || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (!lines.length) { toast("❗ Chưa dán link nào"); return; }
    const kind = g("ed-bulk-kind").value, n = ED.sv - 1;
    lines.forEach((u, i) => { if (!ED.rows[i]) ED.rows[i] = newRow("Tập " + (i + 1)); ED.rows[i].s[n][kind] = u; });
    g("ed-bulk-ta").value = ""; edRenderEps(); toast("✅ Đã điền " + lines.length + " link");
  }
  function edSortRows() {
    if (ED.rows.every((r) => _extractEpNum(r.name) > 0)) ED.rows.sort((a, b) => _extractEpNum(a.name) - _extractEpNum(b.name));
  }

  /* ---------- Lấy dữ liệu từ nguồn (NguonC / KKPhim / VodPhim) ---------- */
  async function edSearchSrc(src, mode, boxId, kw) {
    const box = g(boxId); if (!box) return;
    const typed = String(kw || "").trim();
    const names = [ED.f.titleEn, ED.f.title].filter(Boolean);
    const q = typed || names.join(" ");
    if (!q) { toast("❗ Nhập tên phim hoặc từ khóa trước"); return; }
    const flt = _impReadFilters("ed");
    const sources = src === "all"
      ? (flt.source !== "all" ? [flt.source] : ["nc", "kk", "vp"])
      : [src];
    const label = sources.length === 1 ? (SRCS[sources[0]] && SRCS[sources[0]].tag) : "3 nguồn";
    box.innerHTML = '<div class="ophim-importing">⏳ Đang tra cứu ' + esc(label) + ' và kiểm tra chi tiết từng phim...</div>';
    box.classList.add("show");
    try {
      const ctx = _filmCtx(flt.country || ED.f.countries[0] || "", ED.f.titleEn);
      // Đang sửa một phần cụ thể: chỉ khóa season khi tìm theo tiêu đề có sẵn trong form.
      // Nếu admin gõ tên khác (tìm phim mới) thì không ép season của phim cũ.
      if (!typed) ctx.part = num(ED.f.partNumber);
      const r = await _impCollect({
        prefix: "ed", q, names, year: flt.year || ED.f.year, ctx, sources,
      });
      if (!r.items.length) {
        const miss = r.misses.length ? " (không có kết quả từ: " + r.misses.join(", ") + ")" : "";
        const message = "Không có phim nào khớp bộ lọc" + miss + ". Thử đổi tên, bỏ lọc quốc gia/năm hoặc tắt “Chỉ kết quả khớp chắc”.";
        box.innerHTML = '<div class="ophim-importing">' + esc(message) + '</div>';
        return;
      }
      const hitText = Object.keys(r.hits).map((s) => (IMP_SOURCES[s] || s) + ': “' + r.hits[s] + '”').join(" · ");
      const fltText = [flt.country && "quốc gia " + (COUNTRY_WEB.find(([c]) => c === flt.country) || [, flt.country])[1],
        flt.year && "năm " + flt.year, flt.type && "loại " + flt.type,
        flt.verified && "đã verify"].filter(Boolean).join(", ");
      const head = `<div class="ed-sub" style="margin-bottom:6px">${esc(label)}: ${r.items.length} kết quả · ${esc(hitText)}` +
        (fltText ? ` · lọc: ${esc(fltText)}` : "") + " · ✓ khớp = đã xác minh detail theo tên + năm + phần + quốc gia.</div>";
      box.innerHTML = head + r.items.map((m) => {
        const onclick = `edPick('${m._src}','${String(m.slug).replace(/'/g, "\\'")}','${mode}','${boxId}')`;
        return _renderOphimResultItemHTML(m, onclick, SRCS[m._src] && SRCS[m._src].tag);
      }).join("");
    } catch (e) {
      console.error("[IMPORT] tìm phim lỗi:", e);
      box.innerHTML = '<div class="ophim-importing">❌ Lỗi tìm kiếm: ' + esc(e.message || "không rõ") + " — xem F12.</div>";
    }
  }

  function edApplyMeta(m, src) {
    const f = ED.f, put = (k, v) => { if (v) f[k] = v; };
    // Import full = phim khác: xóa meta của phim/ phần cũ trước khi điền từ nguồn mới.
    ["duration", "quality", "sub", "tmdbId", "tmdbScore", "imdbId", "imdbScore", "seriesGroup", "partNumber"].forEach((k) => { f[k] = ""; });
    f.countries = []; f.genres = [];
    put("title", m.name); put("titleEn", m.origin_name); put("year", String(m.year || ""));
    if (m.content) f.desc = String(m.content).replace(/<[^>]*>/g, "");
    put("poster", m.thumb_url); put("thumb", m.backdrop_url || m.poster_url);
    const cc = [..._countryCodesOf(m.country)]; if (cc.length) f.countries = cc;
    const gs = [...new Set((m.category || []).map((x) => GENRE_IMPORT_MAP[String((x && x.name) || "").toLowerCase()]).filter(Boolean))];
    if (gs.length) f.genres = gs;
    f.type = m.type === "single" ? "movie" : "series";
    const lang = subFromLang(m.lang); if (lang) f.sub = lang;
    if (f.type === "series") {
      const tot = num(m.episode_total), cur = _extractEpNum(m.episode_current), ce = String(m.episode_current || "").toLowerCase();
      if (tot) f.totalEp = tot;
      if (cur) f.currentEp = cur;
      f.status = (ce.includes("hoàn") || ce.includes("full")) ? "Hoàn thành" : "Đang chiếu";
    } else f.status = "Hoàn thành";
    // Slug cũng phải đổi theo phim mới, không dính slug của phần đã tìm trước đó.
    f.slug = _slug(f.title); ED.slugAuto = true;

    // Tự điền các field hay thiếu khi import: thời lượng, TMDB/IMDb, phần phim liên quan.
    if (!durMinutes(f.duration)) {
      const mins = durMinutes(m.time || m.duration || m.thoi_luong);
      if (mins) f.duration = mins;
    }
    // Chất lượng: 4K chỉ tin khi import từ VodPhim (SV3); SV1/SV2 dù báo 4K vẫn gộp về HD.
    const qRaw = _normQuality(m.quality);
    if (qRaw) f.quality = src === "vp" ? qRaw : (qRaw === "4K" ? "HD" : qRaw);
    const tm = m.tmdb || {}, im = m.imdb || {};
    if (!f.tmdbId) {
      const tid = String(tm.id || m.tmdb_id || m.tmdbId || "").replace(/^(tv|movie)[-:]?/i, "");
      if (/^\d+$/.test(tid)) {
        const kind = /movie/i.test(String(tm.type || "")) || m.type === "single" ? "movie" : "tv";
        f.tmdbId = kind + tid;
      }
    }
    if (!f.tmdbScore) { const v = parseFloat(tm.vote_average); if (v > 0 && v <= 10) f.tmdbScore = v.toFixed(1); }
    if (!f.imdbId) {
      const iid = String(im.id || m.imdbId || m.imdb_id || "").trim();
      if (/^tt\d+$/i.test(iid)) f.imdbId = iid;
    }
    if (!f.imdbScore) {
      const v = parseFloat(im.vote_average != null ? im.vote_average : (im.rating != null ? im.rating : m.imdbScore));
      if (v > 0 && v <= 10) f.imdbScore = v.toFixed(1);
    }
    // Nhóm phần: nhận diện cả khi tên 2 phần khác nhau (cùng TMDB ID / IMDb / slug gốc
    // hoặc season rõ ràng + cùng quốc gia/năm). Bản import gần đây cũng nằm trong pool.
    if (!f.seriesGroup) {
      const sp = _splitSeason(f.title), sen = _splitSeason(m.origin_name || f.titleEn);
      const part = num(m.season) || num(tm.season) || sp.season || sen.season;
      const matches = _findSeriesMatches(f, { pool: (typeof MOVIES !== "undefined" ? MOVIES : []).concat(_seriesDraftLoad()) });
      const sib = matches.find((x) => (x.partA && x.partB && x.partA !== x.partB) || x.score >= 95) || matches[0];
      if (sib && (sib.score >= 85 || (part > 0 && sib.score >= 70))) {
        // Tên nhóm luôn là tên gốc, không phải tên Việt đã dịch.
        f.seriesGroup = _seriesOriginalName(m) || _seriesOriginalName(sib.movie) || sib.group || sib.movie.seriesGroup || f.title;
        if (part > 0) f.partNumber = part;
      } else if (part > 0) {
        f.seriesGroup = _seriesOriginalName(m) || _stripSeasonText(f.title) || f.title;
        f.partNumber = part;
      }
    }
  }

  /** Nguồn không trả điểm thì thử TMDB (chỉ khi đã lưu key) và OMDb — không hỏi key trong lúc import. */
  async function edFillImportedRatings() {
    const f = ED.f;
    if (!f.tmdbScore && f.tmdbId) {
      const score = await fetchTmdbScore(f.tmdbId);
      if (score) f.tmdbScore = score;
    }
    if (!f.imdbScore && /^tt\d+$/i.test(String(f.imdbId))) {
      try {
        const j = await omdbApi("i=" + encodeURIComponent(f.imdbId)), v = parseFloat(j && j.imdbRating);
        if (j && j.Response === "True" && v > 0) f.imdbScore = v.toFixed(1);
      } catch (e) { console.warn("OMDb theo id lỗi:", e); }
    }
    if (!f.imdbId || !f.imdbScore) {
      try {
        const hit = await omdbLookup(f.titleEn, f.title, f.year, true);
        if (hit) { if (!f.imdbId) f.imdbId = hit.imdbId; if (!f.imdbScore) f.imdbScore = hit.rating; }
      } catch (e) { console.warn("OMDb import lỗi:", e); }
    }
  }

  function edApplyEps(n, sd, movie, sdDub) {
    const f = ED.f, i = n - 1;
    sdDub = sdDub || [];
    // SV2 (KKPhim) dùng link M3U8; SV1/SV3 dùng link embed.
    const epLink = (e) => e ? (i === 1 ? (e.link_m3u8 || e.link_embed) : e.link_embed) : "";
    if (f.type !== "series") {
      const e = sd[0], d = sdDub[0];
      if (epLink(e)) f.embed[i] = epLink(e);
      if (epLink(d)) f.embedDub[i] = epLink(d);
      if (d && d.link_m3u8) f.m3u8Dub[i] = d.link_m3u8;
      return;
    }
    const byKey = {}, part = num(f.partNumber);
    ED.rows.forEach((r) => { byKey[_epKey(r.name, part)] = r; });
    const apply = (list, field, dubField) => list.forEach((e, k) => {
      const nm = e.name || ("Tập " + (k + 1)), key = _epKey(nm, part);
      let r = byKey[key];
      if (!r) { r = newRow(nm); ED.rows.push(r); byKey[key] = r; }
      if (epLink(e)) r.s[i][field] = epLink(e);
      if (dubField && e.link_m3u8) r.s[i][dubField] = e.link_m3u8;
    });
    apply(sd, "link", "");
    apply(sdDub, "dub", "m3u8Dub");
    edSortRows();
    if (movie) {
      const tot = num(movie.episode_total), ongoing = f.status !== "Hoàn thành";
      if (ongoing && tot > num(f.totalEp)) { f.totalEp = tot; setv("ed-totalEp", tot); }
    }
    let mx = 0; ED.rows.forEach((r) => { if (r.s.some((s) => s.link || s.dub)) mx = Math.max(mx, _extractEpNum(r.name)); });
    if (mx > num(f.currentEp)) { f.currentEp = mx; setv("ed-currentEp", mx); }
  }

  async function edPick(src, slug, mode, boxId) {
    const box = g(boxId); if (box) { box.innerHTML = ""; box.classList.remove("show"); }
    toast("⏳ Đang lấy dữ liệu từ " + SRCS[src].tag + "...");
    try {
      const d = await SRCS[src].api().detail(slug);
      const m = d && d.movie;
      if (!m) { toast("❌ Không lấy được dữ liệu phim"); return; }
      const sd = pickVietsubServerData(d.episodes || [], _extractEpNum(m.episode_current));
      const sdDub = pickDubServerData(d.episodes || []);
      if (mode === "full") { edApplyMeta(m, src); await edFillImportedRatings(); }
      if (mode !== "full") {
        const f = ED.f, ctx = _filmCtx(f.countries[0] || "", f.titleEn); ctx.part = num(f.partNumber);
        const checked = _asChecked(m);
        const label = m.name + " (" + (m.origin_name || "?") + ", " + (m.year || "?") + ")";
        if (!_isSameFilm([f.titleEn, f.title], f.year, checked, ctx)) {
          if (!confirm("⚠️ " + SRCS[src].tag + " trả về phim không chắc khớp tên/năm/phần/quốc gia:\n" + label + "\n\nVẫn điền link?")) return;
        } else {
          const mine = ED.f.countries[0], codes = _countryCodesOf(m.country);
          if (mine && codes.size && !codes.has(mine) && !confirm("⚠️ Phim này khác quốc gia với phim đang sửa:\n" + label + "\n\nVẫn điền link?")) return;
        }
      }
      // Nhớ slug đã verify của riêng nguồn này -> edSave gửi vào extra.sourceSlug.
      ED.f.sourceSlug = ED.f.sourceSlug || {};
      ED.f.sourceSlug[src] = slug;
      edApplyEps(SRCS[src].n, sd, m, sdDub);
      if (mode === "full") { _seriesDraftAdd(ED.f); edRender(); toast("✅ Đã import từ " + SRCS[src].tag + " — đang tự khớp các server còn lại..."); edAutoAll(src, true); }
      else { edRenderEps(); toast((sd.length || sdDub.length) ? "✅ Đã điền link " + SRCS[src].name + " (" + Math.max(sd.length, sdDub.length) + " tập)" : "⚠️ Phim này chưa có link trên " + SRCS[src].tag); }
    } catch (e) { toast("❌ Lỗi: " + e.message); }
  }

  async function edAutoSrc(src) {
    const api = SRCS[src].api(), f = ED.f, names = [f.titleEn, f.title];
    const ctx = _filmCtx(f.countries[0] || "", f.titleEn); ctx.part = num(f.partNumber);
    const slugs = f.sourceSlug || {};
    const opts = { source: src, part: ctx.part, slug: slugs[src] || "" };
    // Ưu tiên slug đã lưu cho nguồn này (gọi thẳng detail), rồi mới tìm lại bằng nhiều query.
    let found = await _pickVerifiedFilm(api, [], names, f.year, ctx, opts);
    opts.slug = "";
    if (!found) {
      for (const q of _searchQueriesFor(names)) {
        const r = src === "nc" ? await api.search(q, 12) : await api.search(q);
        found = await _pickVerifiedFilm(api, r?.data?.items || [], names, f.year, ctx, opts);
        if (found) break;
      }
    }
    if (!found) return false;
    const d = found.detail;
    f.sourceSlug = f.sourceSlug || {};
    f.sourceSlug[src] = found.pick.slug || slugs[src] || "";
    edApplyEps(SRCS[src].n, pickVietsubServerData(d.episodes || [], _extractEpNum(d.movie.episode_current)), d.movie, pickDubServerData(d.episodes || []));
    return true;
  }
  async function edAutoAll(skip, quiet) {
    if (!String(ED.f.title || ED.f.titleEn).trim()) { toast("❗ Nhập tên phim trước"); return; }
    const myId = ED.id, ok = [];
    if (!quiet) toast("⏳ Đang tự khớp 3 server theo tên phim...");
    for (const s of ["nc", "kk", "vp"]) {
      if (s === skip) continue;
      try { if (await edAutoSrc(s)) ok.push(SRCS[s].tag); } catch (e) { console.warn("edAutoSrc", s, e); }
    }
    if (ED.id !== myId || !g("ed-eps")) return;
    edRenderEps();
    toast(ok.length ? "✅ Đã tự khớp: " + ok.join(", ") : "ℹ️ Không tìm thấy thêm nguồn nào khớp tên + năm + quốc gia");
  }

  /* ---------- TMDB ---------- */
  async function edTmdb() {
    let key = ""; try { key = localStorage.getItem("np_tmdb_key") || ""; } catch (e) {}
    if (!key) {
      key = (prompt("Nhập TMDB API key (v3) hoặc Read Access Token:") || "").trim();
      if (!key) return;
      try { localStorage.setItem("np_tmdb_key", key); } catch (e) {}
    }
    const mm = String(ED.f.tmdbId || "").trim().toLowerCase().match(/^(tv|movie)?\s*[-:]?\s*(\d+)$/);
    if (!mm) { toast("❗ TMDB ID dạng tv314198 hoặc movie12345"); return; }
    const kind = mm[1] || (ED.f.type === "series" ? "tv" : "movie"), bearer = key.length > 40;
    toast("⏳ Đang lấy dữ liệu TMDB...");
    try {
      const url = `https://api.themoviedb.org/3/${kind}/${mm[2]}?language=vi-VN&append_to_response=credits,external_ids${bearer ? "" : "&api_key=" + encodeURIComponent(key)}`;
      const r = await fetch(url, { headers: bearer ? { Authorization: "Bearer " + key } : {} });
      if (!r.ok) throw new Error(r.status === 401 ? "Khóa TMDB không hợp lệ" : "TMDB lỗi " + r.status);
      const d = await r.json(), f = ED.f;
      f.tmdbId = kind + mm[2];
      if (d.vote_average) f.tmdbScore = d.vote_average.toFixed(1);
      if (d.external_ids && d.external_ids.imdb_id) f.imdbId = d.external_ids.imdb_id;
      const cast = ((d.credits && d.credits.cast) || []).slice(0, 10).map((c) => c.name);
      if (cast.length) f.cast = cast.join(", ");
      const dir = kind === "tv" ? (d.created_by || []).map((c) => c.name) : ((d.credits && d.credits.crew) || []).filter((c) => c.job === "Director").map((c) => c.name);
      if (dir.length) f.director = dir.join(", ");
      if (!f.desc && d.overview) f.desc = d.overview;
      if (!f.duration) f.duration = d.runtime || (d.episode_run_time || [])[0] || "";
      if (!f.poster && d.poster_path) f.poster = "https://image.tmdb.org/t/p/w500" + d.poster_path;
      if (!f.thumb && d.backdrop_path) f.thumb = "https://image.tmdb.org/t/p/w1280" + d.backdrop_path;
      if (!f.genres.length) f.genres = [...new Set((d.genres || []).map((x) => TM_G[x.id]).filter(Boolean))];
      if (kind === "tv" && !f.totalEp && d.number_of_episodes) f.totalEp = d.number_of_episodes;
      edRender();
      toast("✅ Đã lấy dữ liệu từ TMDB");
    } catch (e) { toast("❌ " + e.message); }
  }

  /* ---------- OMDb: tự lấy điểm IMDb (không cần key, cho phép CORS) ---------- */
  async function omdbApi(q) {
    try {
      const r = await fetch(`https://www.omdbapi.com/?${q}&apikey=trilogy`, { cache: "no-store" });
      if (!r.ok) return null;
      const j = await r.json();
      return j && j.Response === "True" ? j : null;
    } catch (e) { console.warn("OMDb lỗi:", e); return null; }
  }
  // Chuẩn hóa tên để so khớp (bỏ dấu, hoa-thường, & == and)
  function _omdbNorm(s) {
    return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
  }
  // Năm phim có nằm trong khoảng năm OMDb ("2015-2022", "2021-", "2019") không
  function _omdbYearOk(omdbYear, target) {
    if (!target) return true;
    const t = parseInt(target, 10); if (!isFinite(t)) return true;
    const s = String(omdbYear || "");
    const a = parseInt(s, 10); if (!isFinite(a)) return true;
    const b = parseInt(s.split("-")[1] || "", 10);
    const end = isFinite(b) ? b : (s.endsWith("-") ? 9999 : a);
    return t >= a - 1 && t <= end + 1;
  }
  // Ứng viên tên: bản gốc + bản bỏ ngoặc cuối / năm cuối / "Season N"
  function _omdbNames(titleEn, title) {
    const out = [];
    const add = (s) => { s = String(s || "").trim().replace(/\s+/g, " "); if (s && out.indexOf(s) === -1) out.push(s); };
    const strip = (n) => n
      .replace(/\s*[\(（][^)）]*[\)）]\s*$/g, "")
      .replace(/\s*[-–—:.]?\s*(?:19|20)\d{2}\s*$/g, "")
      .replace(/\s*[\(（]\s*(?:season|phần|part|ss|pt)\s*\d{1,2}\s*[\)）]/ig, " ")
      .replace(/\s+(?:season|phần|part|ss|pt)\s*\d{1,2}\s*$/ig, "")
      .replace(/\s{2,}/g, " ")
      .trim();
    add(titleEn); add(title);
    for (const n of out.slice()) {
      let c = n;
      for (let i = 0; i < 3; i++) { const d = strip(c); if (!d || d === c) break; add(d); c = d; }
    }
    return out;
  }
  // Chỉ chấp nhận khi TÊN y hệt (không trúng phim phụ), KHÔNG phải tập phụ, năm hợp lệ.
  // Phim có "(Season N)" -> bỏ kiểm tra năm vì OMDb cho điểm cả series.
  function _omdbAccept(j, cand, hasSeason, year, strict) {
    if (!j || j.Response !== "True" || !j.imdbID) return false;
    if (j.Type === "episode") return false;
    if (_omdbNorm(j.Title) !== _omdbNorm(cand)) return false;
    const r = String(j.imdbRating || "");
    if (!/^\d+(\.\d+)?$/.test(r)) return false;
    // strict (dùng khi tự import): luôn so năm, tránh "Crash Season 2" trúng phim Crash 2004.
    if (strict ? !_omdbYearOk(j.Year, year) : (!hasSeason && !_omdbYearOk(j.Year, year))) return false;
    return true;
  }
  // Trả { imdbId, rating, matchedTitle, matchedYear } hoặc null
  async function omdbLookup(titleEn, title, year, strict) {
    const names = _omdbNames(titleEn, title);
    if (!names.length) return null;
    const y = String(year || "").trim();
    const hasSeason = /\b(season|phần|part|ss|pt)\s*\d{1,2}\b/i.test(String(titleEn || "") + " " + String(title || ""));
    for (const name of names) {
      const enc = encodeURIComponent(name);
      const tries = y ? [`t=${enc}&y=${encodeURIComponent(y)}`, `t=${enc}`] : [`t=${enc}`];
      for (const q of tries) {
        const j = await omdbApi(q);
        if (_omdbAccept(j, name, hasSeason, y, strict)) return { imdbId: j.imdbID, rating: String(j.imdbRating), matchedTitle: j.Title, matchedYear: j.Year };
      }
    }
    // Tìm kiếm: chỉ chọn kết quả tên y hệt ứng viên (loại phim phụ)
    for (const name of names.slice(0, 3)) {
      const j = await omdbApi(`s=${encodeURIComponent(name)}`);
      if (!j || !Array.isArray(j.Search) || !j.Search.length) continue;
      const cands = j.Search.filter((x) => x.Type !== "episode" && _omdbNorm(x.Title) === _omdbNorm(name));
      for (const c of cands.slice(0, 3)) {
        const d = await omdbApi(`i=${encodeURIComponent(c.imdbID)}`);
        if (_omdbAccept(d, name, hasSeason, y, strict)) return { imdbId: d.imdbID, rating: String(d.imdbRating), matchedTitle: d.Title, matchedYear: d.Year };
      }
    }
    return null;
  }
  // Bản rút gọn cho chạy hàng loạt: 1–2 request thay vì cascade tìm kiếm.
  async function omdbLookupFast(titleEn, title, year) {
    const names = _omdbNames(titleEn, title).slice(0, 2);
    for (const name of names) {
      try {
        const q = `t=${encodeURIComponent(name)}${year ? "&y=" + encodeURIComponent(year) : ""}`;
        const j = await omdbApi(q);
        if (_omdbAccept(j, name, false, year, true)) return { imdbId: j.imdbID, rating: String(j.imdbRating), matchedTitle: j.Title, matchedYear: j.Year };
      } catch (e) { console.warn("OMDb fast lỗi:", e); }
    }
    return null;
  }
  // Nút trong form sửa phim: tự điền Điểm IMDB + IMDB ID
  async function edOmdb() {
    const f = ED.f;
    if (!String(f.title || "").trim() && !String(f.titleEn || "").trim()) { toast("❗ Nhập tên phim trước"); return; }
    toast("⏳ Đang tra điểm IMDb trên OMDb...");
    const hit = await omdbLookup(f.titleEn, f.title, f.year);
    if (!hit) { toast("❌ OMDb không tìm thấy phim này (thử đổi tên gốc / năm)"); return; }
    f.imdbId = hit.imdbId;
    f.imdbScore = hit.rating;
    edRender();
    toast(`✅ IMDb ${hit.rating} · ${hit.matchedTitle} (${hit.matchedYear}) · ${hit.imdbId}`);
  }

  /* ---------- Lưu ---------- */
  async function edSend(payload, id) {
    const missing = [];
    for (let t = 0; t < 8; t++) {
      const url = id ? `${SB_URL}/rest/v1/${SB_TABLE}?id=eq.${id}` : `${SB_URL}/rest/v1/${SB_TABLE}`;
      const r = await fetch(url, { method: id ? "PATCH" : "POST", headers: SB_HEADERS, body: JSON.stringify(payload) });
      const txt = await r.text();
      if (r.ok) {
        let d = null; try { d = txt ? JSON.parse(txt) : null; } catch (e) {}
        return { ok: true, row: Array.isArray(d) ? d[0] : d, missing };
      }
      const mm = txt.match(/'([a-z0-9_]+)' column/i) || txt.match(/column "?([a-z0-9_.]+)"? (?:of relation|does not exist)/i);
      const col = mm && mm[1].split(".").pop();
      if (col && Object.prototype.hasOwnProperty.call(payload, col)) { delete payload[col]; missing.push(col); continue; }
      let msg = txt; try { const j = JSON.parse(txt); msg = j.message || j.hint || txt; } catch (e) {}
      return { ok: false, err: msg };
    }
    return { ok: false, err: "Bảng thiếu quá nhiều cột" };
  }

  let saving = false;
  async function edSave(pub) {
    if (saving) return;
    const f = ED.f;
    f.title = String(f.title || "").trim();
    if (!f.title) { toast("❗ Vui lòng nhập tiêu đề phim"); return; }
    const series = f.type === "series";
    const eps = series ? ED.rows.map((r) => {
      const o = { name: r.name || "", link: r.s[0].link, link2: r.s[1].link, link3: r.s[2].link };
      if (r.s[0].m3u8) o.m3u8 = r.s[0].m3u8;
      if (r.s[1].m3u8) o.m3u8_2 = r.s[1].m3u8;
      if (r.s[2].m3u8) o.m3u8_3 = r.s[2].m3u8;
      if (r.s[0].dub) o.linkDub = r.s[0].dub;
      if (r.s[1].dub) o.link2Dub = r.s[1].dub;
      if (r.s[2].dub) o.link3Dub = r.s[2].dub;
      if (r.s[0].m3u8Dub) o.m3u8Dub = r.s[0].m3u8Dub;
      if (r.s[1].m3u8Dub) o.m3u8_2Dub = r.s[1].m3u8Dub;
      if (r.s[2].m3u8Dub) o.m3u8_3Dub = r.s[2].m3u8Dub;
      return o;
    }) : [];
    const hasLink = series
      ? eps.some((e) => e.link || e.link2 || e.link3 || e.m3u8 || e.linkDub || e.link2Dub || e.link3Dub)
      : (f.embed.some(Boolean) || f.embedDub.some(Boolean));
    if (pub) {
      if (!f.poster.trim()) { toast("❗ Cần ảnh poster (URL hoặc upload) để xuất bản"); return; }
      if (!hasLink && !confirm("Chưa có link xem nào. Vẫn xuất bản?")) return;
    }
    if (ED.id == null) {
      const keys = _filmIdentityKeys([f.title, f.titleEn]);
      const dup = MOVIES.find((m) => (m.title || "").toLowerCase().trim() === f.title.toLowerCase() || _filmIdentityKeys([m.title, m.titleEn]).some((k) => keys.indexOf(k) !== -1));
      if (dup) { toast("⚠️ Phim “" + f.title + "” đã tồn tại trong hệ thống!"); return; }
    }
    const total = num(f.totalEp);
    const cur = num(f.currentEp) || _maxLinkedEp(eps) || eps.filter((e) => e.link || e.link2 || e.link3 || e.linkDub || e.link2Dub || e.link3Dub).length;
    const done = f.status === "Hoàn thành";
    const epStatus = series ? (f.status === "Trailer" ? "Sắp chiếu" : f.status) : null;
    const ep = series
      ? (done ? "Full " + (total || eps.length) + " tập" : "Tập " + cur + (total ? "/" + total : ""))
      : (f.status === "Trailer" ? "Trailer" : f.status === "Sắp chiếu" ? "Sắp chiếu" : "Full");
    const quality = _normQuality(f.quality) || "";
    let rating = parseFloat(f.imdbScore) > 0 ? String(f.imdbScore) : parseFloat(f.tmdbScore) > 0 ? String(f.tmdbScore) : "N/A";
    // Chưa có điểm nào -> tự tra IMDb trên OMDb trước khi lưu (không chặn lưu nếu OMDb chậm/lỗi)
    if (rating === "N/A" && (String(f.title || "").trim() || String(f.titleEn || "").trim())) {
      try {
        const hit = await Promise.race([
          omdbLookup(f.titleEn, f.title, f.year),
          new Promise((r) => setTimeout(() => r(null), 8000)),
        ]);
        if (hit) { f.imdbId = hit.imdbId; f.imdbScore = hit.rating; rating = hit.rating; }
      } catch (e) { console.warn("OMDb (edSave) lỗi:", e); }
    }
    const durNum = durMinutes(f.duration);
    const extra = {
      slug: f.slug || _slug(f.title), status: f.status, theater: !!f.theater, featured: !!f.featured, trailer: f.trailer, videoCode: f.videoCode,
      duration: durNum ? `${durNum} phút` : "", notice: f.notice, tmdbId: f.tmdbId, imdbId: f.imdbId, tmdbScore: f.tmdbScore, imdbScore: f.imdbScore,
      cast: f.cast, director: f.director, seoTitle: f.seoTitle, metaDesc: f.metaDesc, tags: f.tags,
      views: num(f.views), likes: num(f.likes), dislikes: num(f.dislikes), shows: f.shows, countries: f.countries, formats: quality ? [quality] : [],
      slider: f.slider, m3u8: f.m3u8, m3u8Dub: f.m3u8Dub, sourceSlug: f.sourceSlug || {},
      dubEmbeds: { nc: f.embedDub[0] || "", kk: f.embedDub[1] || "", vp: f.embedDub[2] || "" },
      // Mốc đổi episodes để web biết phải tải lại danh sách tập dù số tập không đổi
      // (admin chỉ thêm/sửa link).
      episodesRevision: Date.now(),
    };
    const payload = {
      title: f.title, titleen: f.titleEn || "", year: String(f.year || ""), genre: f.genres.join(","), country: f.countries[0] || "",
      type: f.type, rating, ep, sub: f.sub, poster: f.poster || "", backdrop: f.thumb || null, description: f.desc || "",
      videosource: series ? null : "dual", embedurl: f.embed[0] || null, embedurl2: f.embed[1] || null, embedurl3: f.embed[2] || null,
      nguonc_embed_lt: f.embedDub[0] || null,
      episodes: eps.length ? JSON.stringify(eps) : null, totalep: series ? (total || null) : null, currentep: series ? (cur || null) : null,
      epstatus: epStatus, series_group: String(f.seriesGroup || "").trim() || null, part_number: num(f.partNumber) || null,
      quality: quality || null, logo: f.logo || null, hidden: !pub, extra,
    };
    saving = true;
    document.querySelectorAll(".ed-acts button").forEach((b) => (b.disabled = true));
    toast("⏳ Đang lưu lên Supabase...");
    try {
      const res = await edSend(payload, ED.id);
      if (!res.ok) { toast("❌ Lưu thất bại: " + String(res.err).slice(0, 140)); return; }
      const id = ED.id != null ? ED.id : (res.row && res.row.id) || nextId++;
      const loc = {
        id, title: f.title, titleEn: f.titleEn, year: String(f.year || ""), genre: f.genres.join(","), country: f.countries[0] || "", type: f.type,
        rating, ep, badge: series ? "hd" : "full", quality, sub: f.sub, poster: f.poster, backdrop: f.thumb || null, desc: f.desc, logo: f.logo || null,
        uploaded: true, videoSource: series ? null : "dual", embedUrl: f.embed[0] || null, embedUrl2: f.embed[1] || null, embedUrl3: f.embed[2] || null,
        embedUrlDub: f.embedDub[0] || null, embedUrl2Dub: f.embedDub[1] || null, embedUrl3Dub: f.embedDub[2] || null, m3u8UrlDub: f.m3u8Dub[0] || null,
        episodes: eps, _epLoaded: true, totalEp: series ? (total || null) : null, currentEp: series ? (cur || null) : null, epStatus,
        seriesGroup: String(f.seriesGroup || "").trim() || null, partNumber: num(f.partNumber) || null, extra, hidden: !pub,
        createdAt: (res.row && res.row.created_at) || new Date().toISOString(),
      };
      const old = MOVIES.find((m) => String(m.id) === String(id));
      if (old) Object.assign(old, loc, { createdAt: old.createdAt || loc.createdAt });
      else MOVIES.unshift(loc);
      _seriesDraftRemove(loc); // đã có trong MOVIES/Supabase → không giữ bản nháp trùng
      uploadedMovies = MOVIES.filter((m) => m.uploaded);
      try { if (pub) HIDDEN.delete(String(id)); else HIDDEN.add(String(id)); } catch (e) {}
      const wasNew = ED.id == null;
      ED.id = id; ED.missing = res.missing;
      try { updateStats(); renderManageList(); } catch (e) {}
      const hd = document.querySelector("#ed-root .ed-top"); 
      if (hd) { hd.querySelector("h1").textContent = "Sửa Video"; hd.querySelector(".hd-sub").textContent = "ID #" + id + " · " + f.title; }
      ADM_PAGES.editor[1] = "Sửa Video"; admTabs();
      edHint();
      toast(res.missing.length
        ? "⚠️ Đã lưu, nhưng bảng thiếu cột: " + res.missing.join(", ") + " — xem hướng dẫn SQL phía trên"
        : (pub ? "✅ Đã xuất bản “" : "✅ Đã lưu nháp “") + f.title + "”" + (wasNew ? " (phim mới)" : "") + " · Chất lượng: " + ((res.row && res.row.quality) || quality || "tự động"));
      const cl = MOVIES.find((m) => String(m.id) === String(id));
      if (cl && !cl.quality) autoFillQuality(cl).catch(() => {});
      if (cl && cl.type === "series") autoFixTotalEp(cl).then((t) => { if (t) { toast("🎞️ Đã tự sửa tổng số tập: " + t); if (String(ED.id) === String(id)) { ED.f.totalEp = t; setv("ed-totalEp", t); } } }).catch(() => {});
    } catch (e) {
      toast("❌ Lỗi lưu phim: " + (e.message || "không xác định"));
    } finally {
      saving = false;
      document.querySelectorAll(".ed-acts button").forEach((b) => (b.disabled = false));
    }
  }

  function edHint() {
    const h = g("ed-hint"); if (!h) return;
    h.innerHTML = ED.missing.length
      ? `<div class="hint">⚠️ Bảng <code>movies</code> thiếu cột: <code>${esc(ED.missing.join(", "))}</code> nên các trường tương ứng chưa được lưu. Chạy SQL này một lần trong Supabase → SQL Editor rồi lưu lại phim:<code class="ed-sql">${esc(SQL_HINT)}</code></div>`
      : "";
  }

  function edBack() {
    ADM_OPEN = ADM_OPEN.filter((x) => x !== "editor");
    admGo("movies");
  }

  /** Điền extra.duration cho các phim còn trống. Gọi không đối số = toàn bộ; truyền id = thử một phim. */
  let durRunning = false;
  async function admFillDurations(only, force) {
    if (durRunning) return;
    const pick = only == null ? null : (Array.isArray(only) ? only : [only]).map(String);
    const list = (typeof MOVIES !== "undefined" ? MOVIES : []).filter((m) => {
      if (!force && durMinutes(m.extra && m.extra.duration)) return false;
      return !pick || pick.indexOf(String(m.id)) >= 0;
    });
    if (!list.length) { toast("✅ Không có phim nào thiếu thời lượng"); return; }
    durRunning = true;
    const btn = g("adm-dur-btn"), status = g("adm-dur-status");
    if (btn) { btn.disabled = true; btn.textContent = "⏳ Đang lấy thời lượng..."; }
    let ok = 0, miss = 0, fail = 0;
    try {
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        try {
          const got = await fetchApiDuration(m);
          if (!got) { miss++; }
          else {
            const extra = Object.assign({}, m.extra || {}, { duration: `${got.minutes} phút` });
            const r = await sbFetch(`${SB_URL}/rest/v1/${SB_TABLE}?id=eq.${m.id}`, {
              method: "PATCH", headers: SB_HEADERS, body: JSON.stringify({ extra }),
            }, 2, 12000);
            if (r.ok) { m.extra = extra; ok++; }
            else {
              const txt = await r.text().catch(() => "");
              console.warn("Lưu duration thất bại", m.id, txt.slice(0, 200));
              fail++;
            }
          }
        } catch (e) { console.warn("Lưu duration lỗi", m.id, e); fail++; }
        const done = i + 1;
        if (status) status.textContent = `Đã xử lý ${done}/${list.length} · lưu ${ok} · không tìm thấy ${miss} · lỗi ${fail}`;
        if (done < list.length) await new Promise((res) => setTimeout(res, 120));
      }
      toast(`✅ Xong thời lượng: lưu ${ok}, không tìm thấy ${miss}, lỗi ${fail}`);
    } finally {
      durRunning = false;
      const left = (typeof MOVIES !== "undefined" ? MOVIES : []).filter((m) => !durMinutes(m.extra && m.extra.duration)).length;
      if (btn) {
        btn.disabled = left === 0;
        btn.textContent = left === 0 ? "✅ Đã đủ thời lượng" : `⏱️ Điền thời lượng còn thiếu (${left})`;
      }
    }
  }

  /* ---------- Gắn vào bảng quản trị ---------- */
  ADM_PAGES.editor = ["➕", "Thêm phim mới", ""];
  ADM_HOOK.editor = () => { if (!g("ed-root")) { if (ED.f.title === undefined) { ED.f = edBlank(); } edRender(); } };

  Object.assign(window, {
    edOpen, edBack, edSave, edFillDurationFromApi, edFillRatingsFromApi,
    admFillDurations, admFillRatings, admFillMissingScores, admAuditImdb,
    fetchApiRatings, fetchTmdbScore,
    admFillOneDuration: async (id, force) => { await admFillDurations(id, force); try { renderDashboard(); } catch (e) {} },
    edTab, edUpload, edDrop, edSuggest, edJoin, edJoinMatch, edGroupNameFix, edShowAdd, edShowDel, edTmdb, edOmdb,
    omdbLookup, omdbApi, autoFillImdb,
    edSv, edPage, edEpAdd, edEpDel, edEpGen, edEpClear, edBulkToggle, edBulkApply, edSearchSrc, edPick, edAutoAll,
    g_edFile: (k) => { const e = g("ed-file-" + k); if (e) e.click(); },
    g_v: (id) => (g(id) ? g(id).value : ""),
    ED_q: (v) => { ED.q = v; ED.page = 0; edRenderRows(); },
    ED_flt: (v) => { ED.flt = v; ED.page = 0; edRenderRows(); },
    admEdit: (id) => { const m = MOVIES.find((x) => String(x.id) === String(id)); if (m) edOpen(m.id); },
    openEditModal: (id) => edOpen(id),
    importHotMovie: async (slug, src) => {
      const s = ["nc", "kk", "vp"].indexOf(src) >= 0 ? src : "nc";
      await edOpen(null);
      await edPick(s, slug, "full", "ed-cands-top");
    },
  });

  document.addEventListener("keydown", (ev) => {
    if (typeof ADM_CUR === "undefined" || ADM_CUR !== "editor" || !(ev.ctrlKey || ev.metaKey)) return;
    const k = ev.key.toLowerCase();
    if (k === "s") { ev.preventDefault(); edSave(true); }
    else if (k === "d") { ev.preventDefault(); edSave(false); }
  });

  window.addEventListener("DOMContentLoaded", () => {
    const lay = document.querySelector("#page-upload .upload-layout");
    if (lay) {
      lay.style.setProperty("grid-template-columns", "minmax(0,1fr)", "important");
      if (lay.children[0]) lay.children[0].style.display = "none"; // form cũ → thay bằng trình soạn thảo toàn trang
    }
  });
})();
/* ===== END V4 EDITOR ===== */

