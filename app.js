let _authToken = null;

let _hadSession = false;

let currentUserId = null;

let currentUserMeta = {};

let currentUserProvider = "email";

const VN_FLAG_SVG = '<svg viewBox="0 0 30 20" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect width="30" height="20" fill="#da251d"/><path d="M15.00,4.03 L16.34,8.16 L20.68,8.16 L17.17,10.70 L18.51,14.83 L15.00,12.28 L11.49,14.83 L12.83,10.70 L9.32,8.16 L13.66,8.16Z" fill="#ffff00"/></svg>';

/* ===== Cấu hình API tự đổi được (lưu trong localStorage, ghi đè mặc định) ===== */
const CFG_DEFAULTS = {
        sb_url: "https://tlbumpjugtltznzuwqwt.supabase.co",
        sb_key: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRsYnVtcGp1Z3RsdHpuenV3cXd0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzgyNjc0NDksImV4cCI6MjA5Mzg0MzQ0OX0.EMgx5_nREnfjZaIaLwU9q_KknbnqdxA2fbic_G_Xfdc",
        movie_api: "https://phim.nguonc.com/api",
        kkphim_api: "https://phimapi.com",
        vodphim_api: "https://api.xink.pro/api/content",
      };
const _cfg = (k, d) => { try { return localStorage.getItem("np_cfg_" + k) || d; } catch (e) { return d; } };

const SB_URL = _cfg("sb_url", CFG_DEFAULTS.sb_url);

const SB_KEY = _cfg("sb_key", CFG_DEFAULTS.sb_key);

const SB_TABLE = "movies";

const SB_HEADERS = {
        "apikey": SB_KEY,
        "Content-Type": "application/json",
        "Prefer": "return=representation"
      };

Object.defineProperty(SB_HEADERS, "Authorization", {
        enumerable: true,
        get: function () { return "Bearer " + (_authToken || SB_KEY); }
      });

async function sbFetch(url, opts, tries, timeoutMs) {
        tries = tries || 3; timeoutMs = timeoutMs || 12000;
        let lastErr;
        for (let i = 0; i < tries; i++) {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), timeoutMs);
          try {
            const r = await fetch(url, Object.assign({}, opts, { signal: ctrl.signal }));
            clearTimeout(t);
            if (r.status >= 500 && i < tries - 1) { await new Promise(r => setTimeout(r, 600 * (i + 1))); continue; }
            return r;
          } catch (e) {
            clearTimeout(t); lastErr = e;
            if (i < tries - 1) await new Promise(r => setTimeout(r, 600 * (i + 1)));
          }
        }
        throw lastErr;
      }

async function loadFromStorage() {
        try {
          // Tải bản "nhẹ" (không kèm danh sách tập) để hiện trang nhanh; danh sách tập
          // được tải nền ngay sau đó (xem loadEpisodesInBackground). Nếu bảng thiếu cột
          // (400) thì tự lùi về cách tải cũ để web không bao giờ bị trống.
          const _baseCols = "id,title,titleen,year,genre,country,type,rating,ep,sub,poster,backdrop,description,videosource,embedurl,embedurl2,ophim_slug,totalep,currentep,epstatus,series_group,part_number,created_at";
          const _baseColsNo3 = _baseCols;
          // order thêm id để thứ tự ổn định khi phân trang (tránh trùng/sót khi created_at bằng nhau)
          const _queries = [
            // Ưu tiên có cột quality (badge 4K/HD do admin đặt); bảng chưa có cột (400) -> tự lùi dòng dưới
            `select=${_baseCols},embedurl3,logo,quality,extra,hidden,nguonc_embed_lt&order=created_at.desc,id.desc`,
            `select=${_baseCols},embedurl3,logo,quality,extra,nguonc_embed_lt&order=created_at.desc,id.desc`,
            `select=${_baseCols},embedurl3,logo,quality&order=created_at.desc,id.desc`,
            `select=${_baseCols},embedurl3,logo&order=created_at.desc,id.desc`,
            `select=${_baseCols},logo&order=created_at.desc,id.desc`,
            `select=${_baseCols}&order=created_at.desc,id.desc`,
            `select=*&order=created_at.desc,id.desc`
          ];
          // Supabase mặc định chỉ trả tối đa 1000 dòng/lần → phải tải theo trang,
          // nếu không phim thứ 1001 trở đi sẽ bị mất âm thầm.
          const PAGE = 1000;
          let res, text = "", workingQ = null;
          for (const q of _queries) {
            res = await sbFetch(`${SB_URL}/rest/v1/${SB_TABLE}?${q}&limit=${PAGE}&offset=0`, { headers: SB_HEADERS });
            text = await res.text();
            if (res.ok) { workingQ = q; break; }
            console.warn("Supabase load lỗi:", text);
            if (res.status !== 400) break;
          }
          if (!res.ok) return [];
          let firstPage = JSON.parse(text);
          if (!Array.isArray(firstPage)) return [];
          const _seen = new Map();
          firstPage.forEach(r => _seen.set(r.id, r));
          let _offset = firstPage.length;
          // Tải tiếp các trang sau cho tới khi hết dữ liệu (dừng khi trang trống hoặc quá 50 trang)
          for (let _p = 0; _offset > 0 && _p < 50; _p++) {
            const r2 = await sbFetch(`${SB_URL}/rest/v1/${SB_TABLE}?${workingQ}&limit=${PAGE}&offset=${_offset}`, { headers: SB_HEADERS });
            if (!r2.ok) { console.warn("Supabase load trang tiếp lỗi:", await r2.text()); break; }
            const rows = await r2.json();
            if (!Array.isArray(rows) || !rows.length) break;
            rows.forEach(r => _seen.set(r.id, r));
            _offset += rows.length;
          }
          const data = Array.from(_seen.values());
          return data.map(m => ({
            id: m.id,
            title: m.title || "",
            titleEn: m.titleen || "",
            year: m.year || "",
            genre: m.genre || "",
            country: m.country || "",
            type: m.type || "movie",
            rating: m.rating || "N/A",
            ep: m.ep || "Full",
            badge: m.type === "movie" ? "full" : "hd",
            // Chất lượng admin đặt (4K/HD); FHD cũ được gộp về HD, trống -> tự suy (HD)
            quality: _normQuality(m.quality),
            sub: m.sub || "Vietsub",
            poster: m.poster || "",
            backdrop: _smallImg(m.backdrop, "w1280") || null,
            desc: m.description || "",
            logo: m.logo || null,
            uploaded: true,
            videoSource: m.videosource || null,
            embedUrl: m.embedurl || null,
            embedUrl2: m.embedurl2 || null,
            embedUrl3: m.embedurl3 || null,
            embedUrlDub: (m.extra && m.extra.dubEmbeds && m.extra.dubEmbeds.nc) || m.nguonc_embed_lt || null,
            embedUrl2Dub: (m.extra && m.extra.dubEmbeds && m.extra.dubEmbeds.kk) || null,
            embedUrl3Dub: (m.extra && m.extra.dubEmbeds && m.extra.dubEmbeds.vp) || null,
            videoFile: null,
            episodes: m.episodes ? (typeof m.episodes === "string" ? JSON.parse(m.episodes) : m.episodes) : [],
            _epLoaded: Object.prototype.hasOwnProperty.call(m, "episodes"),
            ophimSlug: m.ophim_slug || null,
            totalEp: m.totalep || null,
            currentEp: m.currentep || null,
            epStatus: m.epstatus || null,
            seriesGroup: m.series_group || null,
            partNumber: m.part_number || null,
            createdAt: m.created_at || null,
            extra: (m.extra && typeof m.extra === "object") ? m.extra : {},
            hidden: m.hidden === true,
          }));
        } catch (e) {
          console.warn("Lỗi kết nối Supabase:", e);
          return [];
        }
      }

let EPISODES_READY = Promise.resolve();

function _applyEpisodes(m, raw) {
        let e = raw;
        try { if (typeof e === "string") e = JSON.parse(e); } catch (_) { e = []; }
        m.episodes = Array.isArray(e) ? e : [];
        m._epLoaded = true;
      }

let _epLoadPromise = null;

function loadEpisodesInBackground() {
        if (_epLoadPromise) return _epLoadPromise;
        const pending = MOVIES.filter(m => m._epLoaded === false);
        if (!pending.length) { EPISODES_READY = Promise.resolve(); return EPISODES_READY; }
        EPISODES_READY = (async () => {
          const CHUNK = 20;
          for (let i = 0; i < pending.length; i += CHUNK) {
            const batch = pending.slice(i, i + CHUNK);
            const ids = batch.map(m => m.id).join(",");
            for (let attempt = 0; attempt < 3; attempt++) {
              try {
                const res = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?select=id,episodes&id=in.(${ids})`, { headers: SB_HEADERS });
                if (!res.ok) throw new Error(await res.text());
                const rows = await res.json();
                const map = new Map(rows.map(r => [r.id, r.episodes]));
                batch.forEach(m => {
                  if (m._epLoaded !== false) return;
                  if (map.has(m.id)) _applyEpisodes(m, map.get(m.id));
                  else { m.episodes = m.episodes || []; m._epLoaded = true; } // phim không còn trên DB -> không để kẹt mãi
                });
                break;
              } catch (e) {
                console.warn("Tải danh sách tập (lô) lỗi:", e);
                await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
              }
            }
          }
        })();
        _epLoadPromise = EPISODES_READY.then(
          () => { _epLoadPromise = null; },
          () => { _epLoadPromise = null; }
        );
        return EPISODES_READY;
      }

async function ensureEpisodes(m) {
        if (!m || m._epLoaded !== false) return;
        await EPISODES_READY;
        if (m._epLoaded !== false) return;
        try {
          const res = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?id=eq.${m.id}&select=episodes`, { headers: SB_HEADERS });
          if (res.ok) {
            const rows = await res.json();
            if (Array.isArray(rows) && rows.length) _applyEpisodes(m, rows[0].episodes);
          }
        } catch (e) { console.warn("ensureEpisodes lỗi:", e); }
      }

async function ensureAllEpisodes() {
        await EPISODES_READY;
        // Tự thử lại tối đa 3 vòng cho những phim chưa tải được (trước đây lỗi 1 lô là phải bấm lại)
        for (let round = 0; round < 3 && MOVIES.some(m => m._epLoaded === false); round++) {
          await loadEpisodesInBackground();
          if (MOVIES.some(m => m._epLoaded === false)) await new Promise(r => setTimeout(r, 800));
        }
        return !MOVIES.some(m => m._epLoaded === false);
      }

async function saveMovieToDB(film) {
        const payload = {
          title: film.title,
          titleen: film.titleEn || "",
          year: film.year,
          genre: film.genre,
          country: film.country,
          type: film.type,
          rating: film.rating || "N/A",
          ep: film.ep || "Full",
          sub: film.sub || "Vietsub",
          poster: film.poster || "",
          backdrop: film.backdrop || null,
          description: film.desc || "",
          videosource: film.videoSource || null,
          embedurl: film.embedUrl || null,
          embedurl2: film.embedUrl2 || null,
          ...(film.embedUrl3 ? { embedurl3: film.embedUrl3 } : {}),
          // Chất lượng badge (4K/HD) — chỉ gửi khi admin có chọn; nếu bảng chưa có cột quality thì tự bỏ cột này
          ...(film.quality ? { quality: film.quality } : {}),
          episodes: film.episodes && film.episodes.length ? JSON.stringify(film.episodes) : null,
          totalep: film.totalEp || null,
          currentep: film.currentEp || null,
          epstatus: film.epStatus || null,
          ophim_slug: film.ophimSlug || null,
          series_group: film.seriesGroup || null,
          part_number: film.partNumber || null,
        };
        let res = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}`, {
          method: "POST",
          headers: SB_HEADERS,
          body: JSON.stringify(payload)
        });
        let text = await res.text();
        // Bảng chưa có cột quality (42703) -> lưu lại không có cột này để phim không bị lỗi
        if (!res.ok && "quality" in payload && text.includes("quality")) {
          delete payload.quality;
          res = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}`, {
            method: "POST",
            headers: SB_HEADERS,
            body: JSON.stringify(payload)
          });
          text = await res.text();
          toast("⚠️ Bảng chưa có cột quality — đã lưu phim, hãy chạy SQL ở Supabase rồi sửa lại để đặt 4K");
        }
        if (!res.ok) {
          let errMsg = text;
          try { const errJson = JSON.parse(text); errMsg = errJson.message || errJson.hint || errJson.error || text; } catch(_) {}
          console.warn("Supabase save lỗi:", text);
          throw new Error(errMsg);
        }
        // Lưu đã thành công (res.ok). Body có thể rỗng hoặc không phải JSON -> không được coi là lỗi lưu.
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }
        return Array.isArray(data) ? (data[0] || null) : (data || null);
      }

async function deleteMovieFromDB(id) {
        try {
          await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?id=eq.${id}`, {
            method: "DELETE",
            headers: SB_HEADERS
          });
        } catch (e) {
          console.warn("Lỗi xóa:", e);
        }
      }

async function updateMovieToDB(id, film) {
        try {
          const payload = {
            title: film.title,
            titleen: film.titleEn || "",
            year: film.year,
            genre: film.genre,
            country: film.country,
            type: film.type,
            rating: film.rating || "N/A",
            ep: film.ep || "Full",
            sub: film.sub || "Vietsub",
            poster: film.poster || "",
            backdrop: film.backdrop || null,
            description: film.desc || "",
            videosource: film.videoSource || null,
            embedurl: film.embedUrl || null,
            embedurl2: film.embedUrl2 || null,
            episodes: film.episodes ? JSON.stringify(film.episodes) : null,
            totalep: film.totalEp || null,
            currentep: film.currentEp || null,
            epstatus: film.epStatus || null,
            ophim_slug: film.ophimSlug || null,
            series_group: film.seriesGroup || null,
            part_number: film.partNumber || null,
          };
          // An toàn: nếu phim này chưa tải được danh sách tập thì KHÔNG ghi đè cột episodes
          const _src = MOVIES.find(x => x.id === id);
          if (_src && _src._epLoaded === false) delete payload.episodes;
          // Chỉ gửi embedurl3 khi có giá trị (hoặc đang xóa giá trị cũ) để không lỗi nếu bảng chưa có cột này
          if (film.embedUrl3 || (_src && _src.embedUrl3)) payload.embedurl3 = film.embedUrl3 || null;
          // 6 ô embed: 3 ô Vietsub dùng cột cũ, 3 ô Thuyết minh lưu trong extra.dubEmbeds
          // (NguonC có sẵn cột nguonc_embed_lt thì ghi thêm, KK/VP không cần ALTER TABLE).
          if (film.embedUrlDub !== undefined || film.embedUrl2Dub !== undefined || film.embedUrl3Dub !== undefined) {
            const oldDub = (_src && _src.extra && _src.extra.dubEmbeds) || {};
            const dub = {
              nc: film.embedUrlDub !== undefined ? film.embedUrlDub : (oldDub.nc || ""),
              kk: film.embedUrl2Dub !== undefined ? film.embedUrl2Dub : (oldDub.kk || ""),
              vp: film.embedUrl3Dub !== undefined ? film.embedUrl3Dub : (oldDub.vp || ""),
            };
            film.extra = Object.assign({}, film.extra, { dubEmbeds: dub });
            if (film.embedUrlDub !== undefined) payload.nguonc_embed_lt = film.embedUrlDub || null;
          }
          if (film.m3u8UrlDub !== undefined) {
            const oldM3 = (film.extra && Array.isArray(film.extra.m3u8Dub) ? film.extra.m3u8Dub : []);
            film.extra = Object.assign({}, film.extra, {
              m3u8Dub: [film.m3u8UrlDub || "", oldM3[1] || "", oldM3[2] || ""],
            });
          }
          // Chất lượng badge: gửi cả khi trống để admin có thể xóa lựa chọn; bảng thiếu cột quality -> tự bỏ
          if (film.quality !== undefined) payload.quality = film.quality || null;
          // Slug riêng từng nguồn và M3U8: luồng legacy trước đây không PATCH các cột này
          // nên sync xong slug/cache bị rơi, danh sách tập M3U8 không khớp với trình soạn thảo.
          if (film.extra && typeof film.extra === "object") payload.extra = film.extra;
          if (film.m3u8Url !== undefined) payload.m3u8url = film.m3u8Url || null;
          if (film.m3u8Episodes !== undefined) payload.m3u8episodes = film.m3u8Episodes ? JSON.stringify(film.m3u8Episodes) : null;
          let res = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?id=eq.${id}`, {
            method: "PATCH",
            headers: SB_HEADERS,
            body: JSON.stringify(payload)
          });
          if (!res.ok) {
            let text = await res.text();
            // Bảng thiếu cột (quality/m3u8url/...) -> bỏ cột đó rồi thử lại, không mất dữ liệu phim
            for (let k = 0; k < 6; k++) {
              const mm = text.match(/'([a-z0-9_]+)' column/i) || text.match(/column "?([a-z0-9_.]+)"? (?:of relation|does not exist)/i);
              const col = mm && mm[1].split(".").pop();
              if (!col || !Object.prototype.hasOwnProperty.call(payload, col)) break;
              delete payload[col];
              if (col === "quality") toast("⚠️ Bảng chưa có cột quality — hãy chạy SQL trong Supabase để bật tính năng 4K");
              res = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?id=eq.${id}`, {
                method: "PATCH", headers: SB_HEADERS, body: JSON.stringify(payload)
              });
              if (res.ok) { updateMovieToDB.lastError = ""; return true; }
              text = await res.text();
            }
            console.warn("Supabase update lỗi:", text);
            updateMovieToDB.lastError = text;
            return false;
          }
          return true;
        } catch (e) {
          console.warn("Lỗi updateMovieToDB:", e);
          updateMovieToDB.lastError = "Không thể kết nối Supabase";
          return false;
        }
      }

let MOVIES_INIT_DONE = false;

let MOVIES = [];

const ADMIN_EMAIL = "";

let currentUserEmail = null;

function isAdmin() {
        return true; // trang quản lí không cần đăng nhập
      }

let nextId = 100;

let uploadedMovies = [];

let posterDataUrl = null,
        backdropDataUrl = null,
        videoFile = null,
        videoSimTimer = null;

/* GENRE_MAP: mã admin đang lưu trong DB (giữ mã cũ để không phải migrate 329 phim).
   Nhãn đã chỉnh theo bộ lọc Thể loại trên web chophim.wtf. Các mã cũ không còn trên web
   (myth/classic/adult/tvshow) vẫn nằm đây để hiển thị đúng phim đã lưu. */
const GENRE_MAP = {"action":"Hành Động", "romance":"Tình Cảm", "comedy":"Hài Hước", "costumes":"Cổ Trang", "psychology":"Tâm Lý", "crime":"Hình Sự", "war":"Chiến Tranh", "sport":"Thể Thao", "martial":"Võ Thuật", "fantasy":"Viễn Tưởng", "adventure":"Phiêu Lưu", "scifi":"Khoa Học", "horror":"Kinh Dị", "music":"Âm Nhạc", "myth":"Thần Thoại", "documentary":"Tài Liệu", "family":"Gia Đình", "drama":"Chính Kịch", "mystery":"Bí Ẩn", "school":"Học Đường", "classic":"Kinh Điển", "adult":"Phim 18+", "anime":"Hoạt Hình", "tvshow":"TV Shows", "hoatHinh":"Hoạt Hình", "langMan":"Lãng Mạn"};

/* 21 thể loại chuẩn từ web: [mã admin, tên hiển thị, slug web]. Dùng cho dropdown, bộ lọc,
   seed/đồng bộ bảng taxonomies và ánh xạ khi import. */
const GENRE_WEB = [
  ["action", "Hành Động", "hanh-dong"], ["romance", "Tình Cảm", "tinh-cam"],
  ["comedy", "Hài Hước", "hai-huoc"], ["costumes", "Cổ Trang", "co-trang"],
  ["psychology", "Tâm Lý", "tam-ly"], ["crime", "Hình Sự", "hinh-su"],
  ["war", "Chiến Tranh", "chien-tranh"], ["sport", "Thể Thao", "the-thao"],
  ["martial", "Võ Thuật", "vo-thuat"], ["fantasy", "Viễn Tưởng", "vien-tuong"],
  ["adventure", "Phiêu Lưu", "phieu-luu"], ["scifi", "Khoa Học", "khoa-hoc"],
  ["documentary", "Tài Liệu", "tai-lieu"], ["horror", "Kinh Dị", "kinh-di"],
  ["drama", "Chính Kịch", "chinh-kich"], ["mystery", "Bí Ẩn", "bi-an"],
  ["hoatHinh", "Hoạt Hình", "hoat-hinh"], ["family", "Gia Đình", "gia-dinh"],
  ["music", "Âm Nhạc", "am-nhac"], ["school", "Học Đường", "hoc-duong"],
  ["langMan", "Lãng Mạn", "lang-man"],
];

/* 3 ngôn ngữ chuẩn từ web (slug chính là giá trị query ?language=PD|TM|LT).
   Admin vẫn lưu giá trị text ở cột sub; taxonomy dùng để đồng bộ danh mục. */
const LANG_WEB = [["PD", "Phụ đề"], ["TM", "Thuyết minh"], ["LT", "Lồng tiếng"]];

/* 23 quốc gia chuẩn từ web: [mã admin, tên, slug web]. 9 mã cũ giữ nguyên,
   14 mã mới được thêm riêng (không gộp vào Âu Mỹ). */
const COUNTRY_WEB = [
  ["cn", "Trung Quốc", "trung-quoc"], ["kr", "Hàn Quốc", "han-quoc"],
  ["jp", "Nhật Bản", "nhat-ban"], ["th", "Thái Lan", "thai-lan"],
  ["us", "Âu Mỹ", "au-my"], ["tw", "Đài Loan", "dai-loan"],
  ["hk", "Hồng Kông", "hong-kong"], ["in", "Ấn Độ", "an-do"],
  ["gb", "Anh", "anh"], ["fr", "Pháp", "phap"], ["ca", "Canada", "canada"],
  ["vn", "Việt Nam", "viet-nam"], ["ru", "Nga", "nga"], ["ph", "Philippines", "philippines"],
  ["au", "Úc", "uc"], ["de", "Đức", "duc"], ["es", "Tây Ban Nha", "tay-ban-nha"],
  ["it", "Ý", "y"], ["tr", "Thổ Nhĩ Kỳ", "tho-nhi-ky"],
  ["id", "Indonesia", "indonesia"], ["mal", "Malaysia", "malaysia"],
  ["br", "Brazil", "brazil"], ["nl", "Hà Lan", "ha-lan"],
];

/* Chuẩn hóa ngôn ngữ từ API về giá trị cột sub mà admin/web đang dùng. */
function subFromLang(raw) {
  const s = String(raw || "").toLowerCase();
  const sub = /vietsub|phụ đề|phu de|\bsub\b/.test(s);
  const tm = /thuyết minh|thuyet minh/.test(s);
  const lt = /lồng tiếng|long tieng/.test(s);
  if (tm && sub) return "Thuyết minh + Vietsub";
  if (lt && sub) return "Lồng tiếng + Vietsub";
  if (tm) return "Thuyết minh";
  if (lt) return "Lồng tiếng";
  if (sub) return "Vietsub";
  return "";
}

const GL = (g) => {
        if (!g) return "";
        return g.split(",").map(x => GENRE_MAP[x.trim()] || x.trim()).join(", ");
      };

function toggleGenreDD(ddId, trigger) {
        const dd = document.getElementById(ddId);
        const isOpen = dd.classList.contains("open");
        // close all
        document.querySelectorAll(".genre-dropdown.open").forEach(el => el.classList.remove("open"));
        document.querySelectorAll(".genre-trigger.open").forEach(el => el.classList.remove("open"));
        if (!isOpen) { dd.classList.add("open"); trigger.classList.add("open"); }
      }

document.addEventListener("click", function(e) {
        if (!e.target.closest(".genre-multi-wrap")) {
          document.querySelectorAll(".genre-dropdown.open").forEach(el => el.classList.remove("open"));
          document.querySelectorAll(".genre-trigger.open").forEach(el => el.classList.remove("open"));
        }
      });

function genreChange(triggerId, hiddenId) {
        const trigger = document.getElementById(triggerId);
        const hidden = document.getElementById(hiddenId);
        const dd = trigger.nextElementSibling;
        const checked = Array.from(dd.querySelectorAll("input:checked")).map(i => i.value);
        hidden.value = checked.join(",");
        trigger.innerHTML = checked.length
          ? checked.map(v => `<span class="genre-tag">${GL(v)}</span>`).join("")
          : '<span class="genre-placeholder">-- Chọn thể loại --</span>';
      }

function setGenreWidget(triggerId, hiddenId, value) {
        const trigger = document.getElementById(triggerId);
        const hidden = document.getElementById(hiddenId);
        const dd = trigger.nextElementSibling;
        const vals = value ? value.split(",").map(x=>x.trim()) : [];
        hidden.value = value || "";
        dd.querySelectorAll("input[type=checkbox]").forEach(cb => {
          cb.checked = vals.includes(cb.value);
        });
        trigger.innerHTML = vals.length
          ? vals.map(v => `<span class="genre-tag">${GL(v)}</span>`).join("")
          : '<span class="genre-placeholder">-- Chọn thể loại --</span>';
      }

function resetGenreWidget(triggerId) {
        const trigger = document.getElementById(triggerId);
        const dd = trigger.nextElementSibling;
        const hidden = trigger.parentElement.querySelector("input[type=hidden]");
        dd.querySelectorAll("input[type=checkbox]").forEach(cb => cb.checked = false);
        if (hidden) hidden.value = "";
        trigger.innerHTML = '<span class="genre-placeholder">-- Chọn thể loại --</span>';
        trigger.classList.remove("open");
        dd.classList.remove("open");
      }

const CL = (c) =>
        ({
          kr: "Hàn Quốc",
          cn: "Trung Quốc",
          tw: "Đài Loan",
          hk: "Hồng Kông",
          jp: "Nhật Bản",
          us: "Âu Mỹ",
          in: "Ấn Độ",
          vn: "Việt Nam",
          th: "Thái Lan",
        })[c] || c;

const HERO_SETTINGS_TABLE = "app_settings";

let HERO_SELECTION = [];

async function loadHeroSelection() {
        try {
          const headers = { apikey: SB_KEY, Authorization: "Bearer " + (_authToken || SB_KEY) };
          const res = await sbFetch(`${SB_URL}/rest/v1/${HERO_SETTINGS_TABLE}?key=eq.hero_movies&select=value`, { headers });
          if (!res.ok) { HERO_SELECTION = []; return; }
          const data = await res.json();
          const row = Array.isArray(data) ? data[0] : null;
          HERO_SELECTION = Array.isArray(row?.value) ? row.value : [];
        } catch (e) {
          console.warn("loadHeroSelection lỗi (có thể chưa tạo bảng app_settings):", e);
          HERO_SELECTION = [];
        }
      }

async function saveHeroSelectionToDB() {
        const headers = {
          apikey: SB_KEY,
          Authorization: "Bearer " + (_authToken || SB_KEY),
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates",
        };
        const res = await fetch(`${SB_URL}/rest/v1/${HERO_SETTINGS_TABLE}?on_conflict=key`, {
          method: "POST",
          headers,
          body: JSON.stringify({ key: "hero_movies", value: HERO_SELECTION }),
        });
        return res.ok;
      }

function escHtml(v) {
        return String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      }

function normalizeStr(s) {
        return (s || "").toLowerCase()
          .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
          .replace(/đ/g, "d").replace(/Đ/g, "D");
      }

const _IMG_LIMITS = {
        // Backdrop hero: 1920 là đủ nét cho khung 21/10 full-width; 2560/q0.9
        // trước đây cho ra file 0,8–1,7 MB, mỗi lần mở trang chủ tải cả chục file.
        backdrop: { maxW: 1920, q: 0.84 },  // ảnh nền hero (hiển thị full-width)
        poster:   { maxW: 600,  q: 0.82 },  // poster thẻ phim
        logo:     { maxW: 600,  q: 0.88 }   // logo tên phim (giữ nền trong suốt)
      };

async function optimizeImageForUpload(file, kind) {
        try {
          const lim = _IMG_LIMITS[kind] || _IMG_LIMITS.backdrop;
          if (!file || !/^image\//.test(file.type)) return file;
          if (file.type === "image/svg+xml" || file.type === "image/gif") return file; // SVG nhẹ sẵn, GIF có thể là ảnh động
          let bmp;
          if (window.createImageBitmap) bmp = await createImageBitmap(file);
          else bmp = await new Promise((res, rej) => {
            const im = new Image(), u = URL.createObjectURL(file);
            im.onload = () => { URL.revokeObjectURL(u); res(im); };
            im.onerror = () => { URL.revokeObjectURL(u); rej(new Error("decode")); };
            im.src = u;
          });
          const w0 = bmp.width || bmp.naturalWidth, h0 = bmp.height || bmp.naturalHeight;
          const ratio = Math.min(1, lim.maxW / w0);
          // ảnh đã nhỏ sẵn (<=150KB và không to hơn giới hạn) -> giữ nguyên
          if (ratio === 1 && file.size <= 150 * 1024) { if (bmp.close) bmp.close(); return file; }
          const c = document.createElement("canvas");
          c.width = Math.max(1, Math.round(w0 * ratio));
          c.height = Math.max(1, Math.round(h0 * ratio));
          const ctx = c.getContext("2d");
          ctx.imageSmoothingQuality = "high";
          if (kind !== "logo") { ctx.fillStyle = "#000"; ctx.fillRect(0, 0, c.width, c.height); }
          ctx.drawImage(bmp, 0, 0, c.width, c.height);
          if (bmp.close) bmp.close();
          const toBlob = (type, q) => new Promise(r => c.toBlob(r, type, q));
          let blob = await toBlob("image/webp", lim.q);
          if (!blob || blob.type !== "image/webp") {
            // trình duyệt không xuất được WebP: logo giữ PNG (trong suốt), ảnh khác dùng JPEG
            blob = kind === "logo" ? await toBlob("image/png") : await toBlob("image/jpeg", lim.q);
          }
          if (!blob || blob.size >= file.size) return file; // nén xong mà không nhẹ hơn -> dùng file gốc
          const ext = blob.type === "image/webp" ? "webp" : blob.type === "image/png" ? "png" : "jpg";
          const base = (file.name || "image").replace(/\.[^.]+$/, "") || "image";
          console.info("[upload] nén ảnh " + kind + ": " + Math.round(file.size / 1024) + "KB -> " + Math.round(blob.size / 1024) + "KB");
          return new File([blob], base + "." + ext, { type: blob.type });
        } catch (e) {
          console.warn("[upload] không nén được, dùng file gốc:", e);
          return file;
        }
      }

async function uploadImageToStorage(file, folder, opts) {
        opts = opts || {};
        const ext = ((file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "")) || "jpg";
        const path = opts.path || `${folder}/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
        const headers = {
          "apikey": SB_KEY,
          "Authorization": "Bearer " + (_authToken || SB_KEY),
          "Content-Type": file.type || "application/octet-stream",
          // Tên file là ngẫu nhiên và không bao giờ bị ghi đè -> cho trình duyệt/CDN cache 1 năm.
          // Avatar dùng đường dẫn cố định + upsert nên chỉ cache ngắn.
          // Lưu ý: ảnh cũ (trước khi có dòng này) đang trả `private, no-cache` nên lần nào
          // mở trang cũng tải lại đủ byte — cần upload lại để ăn cache-control mới.
          "cache-control": opts.upsert ? "public, max-age=3600" : "public, max-age=31536000, immutable"
        };
        if (opts.upsert) headers["x-upsert"] = "true";
        const doUpload = async (withUpsert) => {
          const h = Object.assign({}, headers);
          if (withUpsert) h["x-upsert"] = "true";
          return fetch(`${SB_URL}/storage/v1/object/images/${path}`, { method: "POST", headers: h, body: file });
        };
        const readErr = async (r) => {
          let body = {};
          try { body = await r.clone().json(); } catch (_) {}
          // Supabase Storage hay trả HTTP 400 nhưng mã lỗi thật nằm trong body.statusCode
          return { http: r.status, code: String(body.statusCode || r.status), msg: body.message || body.error || "" };
        };
        let res, err;
        try {
          res = await doUpload(!!opts.upsert);
          if (!res.ok) err = await readErr(res);
          // Bị chặn bởi policy -> thử lại cách còn lại (có/không x-upsert)
          if (!res.ok) { res = await doUpload(!opts.upsert); if (!res.ok) err = await readErr(res); }
          // Token đăng nhập có thể hết hạn/không đủ quyền -> thử lại bằng anon key
          if (!res.ok && _authToken) {
            headers["Authorization"] = "Bearer " + SB_KEY;
            res = await doUpload(false);
            if (!res.ok) { res = await doUpload(true); if (!res.ok) err = await readErr(res); }
          }
        } catch (netErr) {
          throw new Error("Lỗi mạng, không kết nối được máy chủ ảnh");
        }
        if (!res.ok) {
          console.warn("[upload] lỗi:", err);
          const m = (err.msg || "").toLowerCase();
          let hint = "";
          if (m.includes("row-level security") || err.code === "403" || err.code === "401")
            hint = " → Thiếu policy INSERT cho bucket 'images' trong Supabase (xem hướng dẫn SQL)";
          else if (m.includes("mime")) hint = " → Bucket 'images' đang chặn định dạng ảnh này";
          else if (m.includes("bucket") || err.code === "404") hint = " → Chưa có bucket tên 'images'";
          else if (m.includes("size") || err.code === "413") hint = " → Ảnh vượt giới hạn dung lượng của bucket";
          else if (m.includes("invalid")) hint = " → Tên file/đường dẫn không hợp lệ";
          throw new Error("HTTP " + err.http + " (" + err.code + ") " + err.msg + hint);
        }
        return { url: `${SB_URL}/storage/v1/object/public/images/${path}`, path };
      }

function downscaleToDataUrl(file, maxW, kind) {
        return new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onerror = () => reject(new Error("Không đọc được file ảnh"));
          fr.onload = () => {
            if (file.type === "image/svg+xml") return resolve(fr.result);
            const img = new Image();
            img.onerror = () => reject(new Error("File không phải ảnh hợp lệ"));
            img.onload = () => {
              const ratio = Math.min(1, maxW / img.naturalWidth);
              const c = document.createElement("canvas");
              c.width = Math.max(1, Math.round(img.naturalWidth * ratio));
              c.height = Math.max(1, Math.round(img.naturalHeight * ratio));
              const ctx = c.getContext("2d");
              if (kind === "logo") {
                ctx.drawImage(img, 0, 0, c.width, c.height);          // giữ nền trong suốt
                let out = c.toDataURL("image/webp", 0.9);
                if (!out.startsWith("data:image/webp")) out = c.toDataURL("image/png");
                return resolve(out);
              }
              ctx.fillStyle = "#000"; ctx.fillRect(0, 0, c.width, c.height);
              ctx.drawImage(img, 0, 0, c.width, c.height);
              resolve(c.toDataURL("image/jpeg", kind === "poster" ? 0.8 : 0.75));
            };
            img.src = fr.result;
          };
          fr.readAsDataURL(file);
        });
      }

async function uploadOrEmbed(file, folder, kind) {
        file = await optimizeImageForUpload(file, kind); // nén trước -> upload nhanh, tải về cũng nhanh
        try {
          const r = await uploadImageToStorage(file, folder);
          return { url: r.url, embedded: false };
        } catch (err) {
          console.warn("[uploadOrEmbed] Storage lỗi, chuyển sang nhúng ảnh:", err.message);
          const maxW = kind === "poster" ? 600 : kind === "logo" ? 500 : 1280;
          let url = await downscaleToDataUrl(file, maxW, kind);
          // Data URL được lưu thẳng vào cột movies, mà cột backdrop nằm trong MỌI
          // request danh sách (web, admin, auto-sync). Một ảnh nhúng 650KB từng làm
          // list phình 1,13MB/lần. Nén lại mạnh hơn, và chặn hẳn nếu vẫn quá nặng.
          if (url.length > 120000) {
            const smaller = await downscaleToDataUrl(file, kind === "logo" ? 360 : 960, kind);
            if (smaller.length < url.length) url = smaller;
          }
          if (url.length > 200000) {
            throw new Error("Ảnh nhúng quá lớn (>150KB sau khi nén) — bucket 'images' chưa cho upload public nên không lưu được ảnh vào DB. Sửa policy bucket rồi thử lại.");
          }
          return { url, embedded: true, reason: err.message };
        }
      }

const _EMBED_WARN = "⚠️ Storage chưa cho upload — đã dùng ảnh nhúng thay thế (vẫn hiển thị bình thường)";

function imgPreviewFail(img, label) {
        img.onerror = null;
        console.warn("[preview] " + (label || "Ảnh không hiển thị được"), img.src);
        img.style.opacity = "0.35";
        img.title = label || "Ảnh không hiển thị được";
      }

function _isHttpUrl(u) { return /^https?:\/\/\S+\.\S+/i.test(u); }

let _posterUrlTimer = null, _backdropUrlTimer = null;

function dragOver(e, id) {
        e.preventDefault();
        document.getElementById(id).classList.add("drag");
      }

function dragLeave(id) {
        document.getElementById(id).classList.remove("drag");
      }

function dropFile(e, type) {
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (!f) return;
        if (type === "poster") {
          dragLeave("poster-drop");
          handlePosterFile(f);
        } else if (type === "backdrop") {
          dragLeave("backdrop-drop");
          handleBackdropFile(f);
        }
      }

function handlePosterUrl(url) {
        url = (url || "").trim();
        clearTimeout(_posterUrlTimer);
        if (!url) return;
        // Chờ người dùng gõ xong + chỉ xử lý khi là link hợp lệ (trước đây mỗi phím gõ đều báo "Ảnh không tải được")
        _posterUrlTimer = setTimeout(() => {
          if (!_isHttpUrl(url)) return;
          posterDataUrl = url;
          const d = document.getElementById("poster-drop");
          d.innerHTML = `<img src="${url}" alt="poster" onerror="imgPreviewFail(this,'Link ảnh không tải được')"><button class="poster-remove" onclick="event.stopPropagation();removePoster()">✕</button>`;
        }, 500);
      }

function handleBackdropUrl(url) {
        url = (url || "").trim();
        clearTimeout(_backdropUrlTimer);
        if (!url) return;
        _backdropUrlTimer = setTimeout(() => {
          if (!_isHttpUrl(url)) return;
          backdropDataUrl = url;
          const d = document.getElementById("backdrop-drop");
          d.innerHTML = `<img src="${url}" alt="backdrop" onerror="imgPreviewFail(this,'Link ảnh không tải được')" style="width:100%;height:100%;object-fit:cover;"><button class="poster-remove" onclick="event.stopPropagation();removeBackdrop()">✕</button>`;
        }, 500);
      }

async function handlePosterFile(f) {
        if (!f) return;
        const input = document.getElementById("poster-file-input");
        if (f.size > 10 * 1024 * 1024) { toast("❌ Poster tối đa 10MB"); if (input) input.value = ""; return; }
        toast("⏳ Đang upload poster...");
        try {
          const { url, embedded } = await uploadOrEmbed(f, "posters", "poster");
          posterDataUrl = url;
          const d = document.getElementById("poster-drop");
          d.innerHTML = `<img src="${url}" alt="poster" onerror="imgPreviewFail(this,'Đã upload nhưng không xem được ảnh — kiểm tra bucket images đã Public chưa')"><button class="poster-remove" onclick="event.stopPropagation();removePoster()">✕</button>`;
          toast(embedded ? _EMBED_WARN : "✅ Upload poster thành công!");
        } catch (err) {
          console.warn("Upload poster lỗi:", err);
          toast("❌ Upload poster thất bại: " + err.message + ". Bạn có thể dán link URL ảnh thay thế.");
        } finally {
          if (input) input.value = "";
        }
      }

function removePoster() {
        posterDataUrl = null;
        document.getElementById("poster-drop").innerHTML =
          `<div class="pd-icon">🖼</div><div class="pd-txt">Kéo & thả ảnh vào đây<br>hoặc</div><div class="pd-btn">Chọn file ảnh</div>`;
        document.getElementById("poster-file-input").value = "";
      }

async function handleBackdropFile(f) {
        if (!f) return;
        const input = document.getElementById("backdrop-file-input");
        if (f.size > 20 * 1024 * 1024) { toast("❌ Backdrop tối đa 20MB"); if (input) input.value = ""; return; }
        toast("⏳ Đang upload backdrop...");
        try {
          const { url, embedded } = await uploadOrEmbed(f, "backdrops", "backdrop");
          backdropDataUrl = url;
          const d = document.getElementById("backdrop-drop");
          d.innerHTML = `<img src="${url}" alt="backdrop" onerror="imgPreviewFail(this,'Đã upload nhưng không xem được ảnh — kiểm tra bucket images đã Public chưa')" style="width:100%;height:100%;object-fit:cover;"><button class="poster-remove" onclick="event.stopPropagation();removeBackdrop()">✕</button>`;
          toast(embedded ? _EMBED_WARN : "✅ Upload backdrop thành công!");
        } catch (err) {
          console.warn("Upload backdrop lỗi:", err);
          toast("❌ Upload backdrop thất bại: " + err.message + ". Bạn có thể dán link URL ảnh thay thế.");
        } finally {
          if (input) input.value = "";
        }
      }

function removeBackdrop() {
        backdropDataUrl = null;
        document.getElementById("backdrop-drop").innerHTML =
          `<div class="pd-icon">🌅</div><div class="pd-txt">Tỉ lệ 16:9 · Kéo thả hoặc chọn file</div>`;
        document.getElementById("backdrop-file-input").value = "";
      }

function toggleUploadType() {
        const type = document.getElementById("u-type").value;
        const movieSec        = document.getElementById("u-movie-section");
        const seriesSec       = document.getElementById("u-series-section");
        const videoCard       = document.getElementById("u-video-card");
        const seriesGroupBlock= document.getElementById("u-series-group-block"); // block nhiều phần (có id rõ ràng)

        // Block liên kết nhiều phần: LUÔN HIỂN THỊ
        if (seriesGroupBlock) seriesGroupBlock.style.display = "";

        if (type === "series") {
          if (movieSec)  movieSec.style.display  = "none";
          if (seriesSec) seriesSec.style.display  = "block";
          if (videoCard) videoCard.style.display  = "none";
          const btn = document.getElementById("btn-submit");
          if (btn) btn.textContent = "⬆ Thêm Phim";
        } else {
          if (movieSec)  movieSec.style.display  = "block";
          if (seriesSec) seriesSec.style.display  = "none";
          if (videoCard) videoCard.style.display  = "block";
          const btn = document.getElementById("btn-submit");
          if (btn) btn.textContent = "⬆ Thêm Phim";
        }
      }

function uploadAddEpisode(idx, link, link2, link3) {
        link = link || "";
        link2 = link2 || "";
        link3 = link3 || "";
        const list = document.getElementById("u-ep-list");
        const row = document.createElement("div");
        row.className = "u-ep-row";
        row.style.cssText = "display:grid;grid-template-columns:120px 1fr 1fr 1fr 36px;gap:8px;align-items:center;background:var(--card);padding:10px;border-radius:8px;border:1px solid var(--border);margin-bottom:0";
        const nameInput = document.createElement("input");
        nameInput.className = "form-input u-ep-name";
        nameInput.type = "text";
        nameInput.value = "Tập " + idx;
        nameInput.placeholder = "Tập " + idx + " - Vietsub";
        nameInput.style.cssText = "margin:0;font-size:13px";
        const linkInput = document.createElement("input");
        linkInput.className = "form-input u-ep-link";
        linkInput.type = "text";
        linkInput.value = link;
        linkInput.placeholder = "Link embed tập " + idx + " (Server 1)...";
        linkInput.style.cssText = "margin:0;font-size:13px";
        const link2Input = document.createElement("input");
        link2Input.className = "form-input u-ep-link2";
        link2Input.type = "text";
        link2Input.value = link2;
        link2Input.placeholder = "Link embed tập " + idx + " (Server 2, tùy chọn)...";
        link2Input.style.cssText = "margin:0;font-size:13px";
        const link3Input = document.createElement("input");
        link3Input.className = "form-input u-ep-link3";
        link3Input.type = "text";
        link3Input.value = link3;
        link3Input.placeholder = "Link embed tập " + idx + " (Server 3, tùy chọn)...";
        link3Input.style.cssText = "margin:0;font-size:13px";
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.textContent = "✕";
        delBtn.style.cssText = "background:#c0392b;color:#fff;border:none;border-radius:6px;width:32px;height:32px;cursor:pointer;font-size:16px;display:flex;align-items:center;justify-content:center;";
        delBtn.onclick = function() { row.remove(); };
        row.appendChild(nameInput);
        row.appendChild(linkInput);
        row.appendChild(link2Input);
        row.appendChild(link3Input);
        row.appendChild(delBtn);
        list.appendChild(row);
      }

function getUploadEpisodes() {
        return Array.from(document.querySelectorAll(".u-ep-row")).map(function(r, i) {
          const nameEl = r.querySelector(".u-ep-name");
          const link2El = r.querySelector(".u-ep-link2");
          const link3El = r.querySelector(".u-ep-link3");
          return {
            name: nameEl ? nameEl.value.trim() || ("Tập " + (i + 1)) : ("Tập " + (i + 1)),
            link: r.querySelector(".u-ep-link").value.trim(),
            link2: link2El ? link2El.value.trim() : "",
            link3: link3El ? link3El.value.trim() : "",
          };
        });
      }

function addNewEmbedEpisode() {
        const currentCount = document.getElementById("u-ep-list").querySelectorAll(".u-ep-row").length;
        uploadAddEpisode(currentCount + 1, "", "", "");
      }

function generateEpisodeList() {
        const total = parseInt(document.getElementById("u-total-ep").value) || 0;
        if (!total || total < 1) return;
        if (total > 200) { toast("❗ Tối đa 200 tập"); return; }
        const list = document.getElementById("u-ep-list");
        const existingLinks = Array.from(list.querySelectorAll(".u-ep-row")).map(function(r) { return r.querySelector(".u-ep-link").value.trim(); });
        const existingLinks2 = Array.from(list.querySelectorAll(".u-ep-row")).map(function(r) { const l2 = r.querySelector(".u-ep-link2"); return l2 ? l2.value.trim() : ""; });
        const existingLinks3 = Array.from(list.querySelectorAll(".u-ep-row")).map(function(r) { const l3 = r.querySelector(".u-ep-link3"); return l3 ? l3.value.trim() : ""; });
        list.innerHTML = "";
        for (var i = 1; i <= total; i++) {
          uploadAddEpisode(i, existingLinks[i - 1] || "", existingLinks2[i - 1] || "", existingLinks3[i - 1] || "");
        }
        toast("✅ Đã tạo " + total + " tập Embed");
      }

function submitFilm() {
        const btn = document.getElementById("btn-submit");
        // Chặn double-click ngay lập tức
        if (btn.disabled) return;
        btn.disabled = true;
        btn.textContent = "⏳ Đang kiểm tra...";

        const title = document.getElementById("u-title").value.trim();
        const genre = document.getElementById("u-genre").value;
        const type = document.getElementById("u-type").value;
        const country = document.getElementById("u-country").value;
        const year = document.getElementById("u-year").value.trim();

        function resetBtn() {
          btn.disabled = false;
          btn.textContent = "⬆ Thêm Phim Vào Hệ Thống";
        }

        if (!title) { toast("❗ Vui lòng nhập tên phim"); resetBtn(); return; }
        if (!genre) { toast("❗ Vui lòng chọn ít nhất 1 thể loại"); resetBtn(); return; }
        if (!type) { toast("❗ Vui lòng chọn loại phim"); resetBtn(); return; }
        if (!country) { toast("❗ Vui lòng chọn quốc gia"); resetBtn(); return; }
        if (!year) { toast("❗ Vui lòng nhập năm phát hành"); resetBtn(); return; }

        // Kiểm tra trùng lặp theo tên phim (không phân biệt hoa thường)
        const titleLower = title.toLowerCase().trim();
        const _titleEnNew = (document.getElementById("u-title-en")?.value || "").trim();
        const _newKeys = _filmIdentityKeys([title, _titleEnNew]);
        // Trùng nếu cùng tên, HOẶC cùng phim nhưng 1 bên ghi "(Phần 1)" còn bên kia không (Phần 2 trở đi vẫn là phim khác)
        const duplicate = MOVIES.find(m =>
          (m.title && m.title.toLowerCase().trim() === titleLower) ||
          _filmIdentityKeys([m.title, m.titleEn]).some(k => _newKeys.indexOf(k) !== -1));
        if (duplicate) {
          toast('⚠️ Phim "' + title + '" đã tồn tại trong hệ thống!');
          resetBtn();
          return;
        }

        // Poster: ưu tiên URL nhập tay
        const posterUrlInput = document.getElementById("u-poster-url").value.trim();
        if (posterUrlInput) posterDataUrl = posterUrlInput;
        if (!posterDataUrl) { toast("❗ Vui lòng nhập link URL poster hoặc tải poster lên"); resetBtn(); return; }
        // Từ chối base64 quá lớn
        if (posterDataUrl.startsWith("data:") && posterDataUrl.length > 200000) {
          toast("❗ Poster quá lớn! Hãy dùng link URL ảnh thay vì upload file."); resetBtn(); return;
        }

        // Validate series
        let episodes = [], totalEp = null, currentEp = null, epStatus = null, epDisplay = "Full";
        if (type === "series") {
          totalEp = parseInt(document.getElementById("u-total-ep").value) || 0;
          if (!totalEp) { toast("❗ Vui lòng nhập tổng số tập"); resetBtn(); return; }
          currentEp = parseInt(document.getElementById("u-current-ep").value) || 0;
          epStatus = document.getElementById("u-ep-status").value;
          episodes = getUploadEpisodes();

          // ✅ Cần ít nhất 1 tập có link — chấp nhận SV1 (embed) HOẶC SV2,
          // vì phim chỉ có trên KKPhim (chưa có ở NguonC) sẽ chỉ có SV2.
          const embedCount = episodes.filter(e => e.link || e.link2 || e.link3).length;

          if (embedCount === 0) {
            toast("❗ Phim bộ cần ít nhất 1 tập có link (Server 1 hoặc Server 2)");
            resetBtn();
            return;
          }

          const cur = currentEp || episodes.filter(e => e.link).length;
          epDisplay = epStatus === "Hoàn thành" ? ("Full " + totalEp + " tập") : ("Tập " + cur + "/" + totalEp);
        } else {
          // Phim lẻ: cần có link ở SV1 HOẶC SV2 — phim chỉ có ở KKPhim sẽ chỉ có SV2.
          const embedVal = document.getElementById("u-embed-url").value.trim();
          const embedVal2 = (document.getElementById("u-embed-url-2")?.value || "").trim();
          const embedVal3 = (document.getElementById("u-embed-url-3")?.value || "").trim();
          if (!embedVal && !embedVal2 && !embedVal3) {
            toast("❗ Vui lòng nhập link nguồn Embed (Server 1 hoặc Server 2)"); resetBtn(); return;
          }
          epDisplay = document.getElementById("u-ep").value.trim() || "Full";
        }

        btn.textContent = "⏳ Đang lưu lên Supabase...";

        const newFilm = {
          title,
          titleEn: document.getElementById("u-title-en").value.trim(),
          year,
          genre,
          country,
          type,
          rating: document.getElementById("u-rating").value || "N/A",
          ep: epDisplay,
          badge: type === "movie" ? "full" : "hd",
          quality: document.getElementById("u-quality")?.value || "",
          sub: document.getElementById("u-sub").value,
          poster: posterDataUrl,
          backdrop: backdropDataUrl || null,
          desc: document.getElementById("u-desc").value.trim(),
          uploaded: true,
          videoSource: "dual",
          videoFile: null,
          embedUrl: document.getElementById("u-embed-url").value.trim() || null,
          embedUrl2: document.getElementById("u-embed-url-2")?.value.trim() || null,
          embedUrl3: document.getElementById("u-embed-url-3")?.value.trim() || null,
          ophimSlug: _currentOPhimSlug || null,
          episodes,
          totalEp,
          currentEp,
          epStatus,
          seriesGroup: document.getElementById("u-series-group").value.trim() || null,
          partNumber: parseInt(document.getElementById("u-part-number").value) || null,
          createdAt: new Date().toISOString(),
        };

        btn.textContent = "⏳ Đang lưu lên Supabase...";
        saveMovieToDB(newFilm).then(saved => {
          newFilm.id = saved && saved.id ? saved.id : nextId++;
          if (saved && saved.created_at) newFilm.createdAt = saved.created_at;
          // Phim ĐÃ lưu vào DB. Từ đây mọi lỗi (vẽ lại giao diện...) KHÔNG được báo là "lỗi lưu phim".
          MOVIES.unshift(newFilm);
          uploadedMovies.unshift(newFilm);
          [updateStats, renderManageList, resetForm].forEach(function (fn) {
            try { fn(); } catch (uiErr) { console.warn("[submitFilm] lỗi cập nhật giao diện (" + fn.name + "):", uiErr); }
          });
          btn.disabled = false;
          btn.textContent = "⬆ Thêm Phim Vào Hệ Thống";
          toast('✅ Đã thêm phim "' + title + '" thành công!');
          // Tự dò chất lượng (4K/HD) từ nguồn SV3 ở chế độ nền — không chặn việc thêm phim
          if (!newFilm.quality) {
            autoFillQuality(newFilm).then(q => {
              if (q) toast("🏷️ Chất lượng tự nhận diện: " + q + " — " + title);
            }).catch(() => {});
          }
          // Để trống ô "Đánh giá" -> tự tra điểm IMDb trên OMDb ở nền
          if (!String(newFilm.rating || "").trim() || newFilm.rating === "N/A") {
            autoFillImdb(newFilm).then(r => {
              if (r) toast("⭐ Điểm IMDb tự nhận diện: " + r + " — " + title);
            }).catch(() => {});
          }
          // Phim bộ đang chiếu mà tổng tập <= số tập hiện tại (4/4...) -> tự sửa từ nguồn ở nền
          if (newFilm.type === "series") {
            autoFixTotalEp(newFilm).then(t => {
              if (t) toast("🎞️ Đã tự sửa tổng số tập: " + t + " — " + title);
            }).catch(() => {});
          }
        }, err => {
          // Chỉ vào đây khi việc lưu lên Supabase thật sự thất bại
          console.error("submitFilm error:", err);
          toast("❌ Lỗi lưu phim: " + ((err && err.message) || "Không xác định"));
          btn.disabled = false;
          btn.textContent = "⬆ Thêm Phim Vào Hệ Thống";
        });
      }

function resetForm() {
        const $ = (id) => document.getElementById(id) || { style: {}, value: "", selectedIndex: 0, innerHTML: "", textContent: "" };
        [
          "u-title",
          "u-title-en",
          "u-rating",
          "u-desc",
          "u-year",
          "u-total-ep",
          "u-current-ep",
        ].forEach((id) => ($(id).value = ""));
        $("u-ep").value = "Full";
        ["u-type", "u-country", "u-video-source"].forEach(
          (id) => ($(id).selectedIndex = 0),
        );
        resetGenreWidget("u-genre-trigger");
        $("u-sub").selectedIndex = 0;
        const _uq = $("u-quality"); if (_uq) _uq.selectedIndex = 0;
        $("u-ep-status").selectedIndex = 0;
        $("u-embed-url").value = "";
        const uEmbed2 = $("u-embed-url-2"); if (uEmbed2) uEmbed2.value = "";
        const uEmbed3 = $("u-embed-url-3"); if (uEmbed3) uEmbed3.value = "";
        $("u-ep-list").innerHTML = "";
        $("u-poster-url").value = "";
        $("u-backdrop-url").value = "";
        const cedit = $("c-edit-id"); if (cedit) cedit.value = "";
        const cslug = $("c-ophim-slug-hidden"); if (cslug) cslug.value = "";
        // Reset slug toàn cục
        if (typeof _currentOPhimSlug !== "undefined") _currentOPhimSlug = null;
        const btn = $("btn-submit");
        if (btn) btn.textContent = "⬆ Thêm Phim";
        $("u-series-group").value = "";
        $("u-part-number").value = "";
        // Ẩn series-group preview
        const sgPreview = $("u-series-group-preview");
        if (sgPreview) { sgPreview.style.display = "none"; sgPreview.innerHTML = ""; }
        // Reset type sections
        $("u-movie-section").style.display = "block";
        $("u-series-section").style.display = "none";
        const vc = $("u-video-card");
        if (vc) vc.style.display = "block";
        removePoster();
        removeBackdrop();
        videoFile = null;
        const m3u8Sec = $("m3u8-section");
        if (m3u8Sec) m3u8Sec.style.display = "none";
        const embedSec = $("embed-section");
        if (embedSec) embedSec.style.display = "none";
      }

function updateStats() {
        const todayStr = new Date().toDateString();
        const addedToday = MOVIES.filter(m => {
          if (!m.createdAt) return false;
          const d = new Date(m.createdAt);
          return !isNaN(d) && d.toDateString() === todayStr;
        }).length;
        document.getElementById("stat-today").textContent = addedToday;
        document.getElementById("stat-uploaded").textContent =
          uploadedMovies.length;
        document.getElementById("uploaded-count").textContent =
          uploadedMovies.length;
      }

function renderManageList() {
        const q = (document.getElementById("manage-search-input")?.value || "").trim();
        filterNormalManageList(q);
      }

function filterNormalManageList(query) {
        const q = normalizeStr((query || "").trim());
        const source = uploadedMovies.length ? uploadedMovies : MOVIES.filter(m => m.uploaded);
        const filtered = q
          ? source.filter(m =>
              normalizeStr(m.title).includes(q) ||
              normalizeStr(m.titleEn).includes(q)
            )
          : source;

        const el = document.getElementById("manage-list");
        if (!el) return;

        if (!filtered.length) {
          el.innerHTML = `<div class="empty-manage">${q ? `Không tìm thấy "<b>${query}</b>"` : "Chưa có phim nào được tải lên"}</div>`;
          return;
        }
        el.innerHTML = filtered.map(m => `
    <div class="manage-item" id="mi-${m.id}">
      ${m.poster ? `<img class="mi-poster" src="${m.poster}" alt="" loading="lazy" decoding="async">` : `<div class="mi-poster-ph">🎬</div>`}
      <div class="mi-info">
        <div class="mi-title">${escHtml(m.title)}<span class="mi-badge uploaded">ĐÃ TẢI</span></div>
        <div class="mi-meta"><span class="mi-genre">${GL(m.genre)} · </span>${CL(m.country)} · ${m.year}</div>
      </div>
      <div class="mi-actions">
        <button class="mi-btn" onclick="openEditModal(${m.id})" style="color:#f5a623;border-color:#f5a623;">✏️</button>
        <button class="mi-btn del" onclick="deleteFilm(${m.id})">✕</button>
      </div>
    </div>`).join("");
      }

function filterManageList(query) { filterNormalManageList(query); }

window.filterManageList = filterManageList;

window.filterNormalManageList = filterNormalManageList;

function deleteFilm(id) {
        if (!isAdmin()) {
          toast("❌ Chỉ admin mới có thể xóa phim!");
          return;
        }
        if (!confirm("Xoá phim này khỏi hệ thống?")) return;
        deleteMovieFromDB(id);
        MOVIES = MOVIES.filter((m) => m.id !== id);
        uploadedMovies = uploadedMovies.filter((m) => m.id !== id);
        updateStats();
        renderManageList();
        toast("🗑 Đã xoá phim");
      }

const EP_KINDS = {
        m3u8:   { arr: () => window._seriesM3u8Episodes, field: "link",  src: "m3u8",  cls: ".ep-m3u8-btn" },
        embed:  { arr: () => window._seriesEpisodes,     field: "link",  src: "embed", cls: ".ep-embed-btn" },
        embed2: { arr: () => window._seriesEpisodes2,    field: "link2", src: "embed", cls: ".ep-embed2-btn" },
        embed3: { arr: () => window._seriesEpisodes3,    field: "link3", src: "embed", cls: ".ep-embed3-btn" },
      };

function autoFillPartNumber(prefix) {
        const groupInput = document.getElementById(prefix + '-series-group');
        const partInput  = document.getElementById(prefix + '-part-number');
        const preview    = document.getElementById(prefix + '-series-group-preview');
        if (!groupInput) return;

        const groupVal = groupInput.value.trim().toLowerCase();
        if (!groupVal) {
          if (partInput && !partInput.value) partInput.placeholder = 'Tự động';
          if (preview) preview.style.display = 'none';
          return;
        }

        // Tìm trong MOVIES
        const _moviesAll = (typeof MOVIES !== 'undefined' ? MOVIES : []);
        const siblings = [..._moviesAll]
          .filter(m => m.seriesGroup && m.seriesGroup.trim().toLowerCase() === groupVal)
          .sort((a, b) => (a.partNumber || 0) - (b.partNumber || 0));

        // Tự động điền số phần tiếp theo nếu chưa nhập
        if (partInput) {
          const nextPart = siblings.length + 1;
          partInput.placeholder = 'Phần ' + nextPart + ' (tự động)';
          if (!partInput.value) partInput.value = nextPart;
        }

        // Hiển preview các phần đang có
        if (preview) {
          if (siblings.length === 0) {
            preview.innerHTML = '<div style="font-size:11px;color:#a78bfa;padding:5px 8px;background:rgba(139,92,246,0.08);border-radius:6px;">✨ Nhóm mới — sẽ là Phần 1</div>';
          } else {
            const chips = siblings.map(s =>
              '<span style="display:inline-flex;align-items:center;gap:4px;background:rgba(139,92,246,0.15);border:1px solid rgba(139,92,246,0.35);border-radius:5px;padding:2px 8px;font-size:11px;color:#a78bfa;">'
              + '🎬 Phần ' + (s.partNumber || '?') + ' — ' + (s.title || '') + '</span>'
            ).join(' ');
            preview.innerHTML = '<div style="font-size:11px;color:var(--muted);margin-bottom:4px;">Trong nhóm:</div><div style="display:flex;flex-wrap:wrap;gap:4px;">' + chips + '</div>';
          }
          preview.style.display = 'block';
        }
      }

function toast(msg) {
        const t = document.getElementById("toast-el");
        if (!t) return;
        t.textContent = msg;
        // Màu theo loại thông báo
        if (msg.startsWith("✅")) {
          t.style.borderColor = "#2d6a3f";
          t.style.background = "#1a2e22";
          t.style.color = "#4ade80";
        } else if (msg.startsWith("❌") || msg.startsWith("❗")) {
          t.style.borderColor = "#6a2d2d";
          t.style.background = "#2e1a1a";
          t.style.color = "#f87171";
        } else {
          t.style.borderColor = "#383838";
          t.style.background = "#212121";
          t.style.color = "var(--text)";
        }
        t.classList.add("show");
        clearTimeout(t._toastTimer);
        t._toastTimer = setTimeout(() => t.classList.remove("show"), 3000);
      }

function _smallImg(u, size) {
        return typeof u === "string" ? u.replace("image.tmdb.org/t/p/original/", "image.tmdb.org/t/p/" + (size || "w780") + "/") : u;
      }

function _getExistingOphimSlugs() {
        const slugs = new Set();
        (typeof MOVIES !== "undefined" ? MOVIES : []).forEach((m) => {
          if (m.ophimSlug) slugs.add(m.ophimSlug);
        });
        return slugs;
      }

const HOT_MIN_YEAR = new Date().getFullYear() - 1;

const DEFAULT_HOT_FILTERS = { country: "kr", type: "", minYear: HOT_MIN_YEAR, noAnime: true };

const COUNTRY_SEARCH_KEYWORD = {
        kr: "Hàn Quốc", cn: "Trung Quốc", us: "Âu Mỹ", jp: "Nhật Bản",
        vn: "Việt Nam", th: "Thái Lan", tw: "Đài Loan", hk: "Hồng Kông", in: "Ấn Độ",
        gb: "Anh", fr: "Pháp", ca: "Canada", ru: "Nga", ph: "Philippines",
        au: "Úc", de: "Đức", es: "Tây Ban Nha", it: "Ý", tr: "Thổ Nhĩ Kỳ",
        id: "Indonesia", mal: "Malaysia", br: "Brazil", nl: "Hà Lan",
      };

let _countryMapNormKeys = null;

function _getCountryMapNormKeys() {
        if (!_countryMapNormKeys) {
          _countryMapNormKeys = Object.keys(COUNTRY_MAP).map((k) => ({
            norm: normalizeStr(k),
            code: COUNTRY_MAP[k],
          }));
        }
        return _countryMapNormKeys;
      }

function _movieHasCountry(movie, code) {
        const list = movie?.country || [];
        // Nếu nguồn (NguonC) không trả dữ liệu quốc gia cho phim này (mảng
        // rỗng), coi là "không rõ" và KHÔNG loại phim chỉ vì thiếu dữ liệu —
        // tương tự cách xử lý "không rõ năm" ở dưới. Nếu loại thẳng, mà nguồn
        // hay thiếu field quốc gia, bộ lọc quốc gia sẽ luôn ra 0 kết quả.
        if (!list.length) return "unknown";
        const keys = _getCountryMapNormKeys();
        return list.some((c) => {
          const n = normalizeStr(c?.name || "");
          if (!n) return false;
          return keys.some((e) => e.code === code && n.includes(e.norm));
        });
      }

function _movieIsAnimation(movie) {
        return (movie?.category || []).some((c) => {
          const n = normalizeStr(c?.name || "");
          return n.includes("hoat hinh") || n.includes("anime");
        });
      }

async function _movieMatchesFilter(slug, filters, stats, src, itemRef) {
        const f = filters || {};
        try {
          const data = src === "kk" ? await KKPhimAPI.detail(slug) : await MovieAPI.detail(slug);
          const m = data?.movie;
          if (!m) { if (stats) stats.noData++; return false; }
          // Ghi lại trạng thái "đang chiếu" (và năm chính xác hơn nếu có) lên
          // chính item trong danh sách, để sau đó sắp xếp phim đang chiếu lên
          // đầu — làm SỚM ở đây (trước khi có thể bị loại bởi các điều kiện
          // lọc bên dưới) để luôn có đủ dữ liệu cho mọi phim đã kiểm tra.
          if (itemRef) {
            itemRef._isAiring = !!m.isAiring;
            if (m.year) itemRef.year = m.year;
          }
          if (f.country) {
            const hasCountry = _movieHasCountry(m, f.country);
            if (hasCountry === false) { if (stats) stats.country++; return false; }
          }
          if (f.exactYear) {
            // Khớp ĐÚNG năm đã chọn (không lấy năm sau/trước). Nếu nguồn
            // không rõ năm (0) thì vẫn bỏ qua điều kiện này, tương tự cách
            // xử lý "không rõ quốc gia" ở trên.
            const year = parseInt(m.year) || 0;
            if (year && year !== f.exactYear) { if (stats) stats.year++; return false; }
          } else if (f.minYear) {
            const year = parseInt(m.year) || 0;
            if (year && year < f.minYear) { if (stats) stats.year++; return false; } // không rõ năm thì bỏ qua điều kiện này
          }
          if (f.noAnime && _movieIsAnimation(m)) { if (stats) stats.anime++; return false; }
          if (f.type && m.type !== f.type) { if (stats) stats.type++; return false; }
          if (stats) stats.passed++;
          return true;
        } catch (e) {
          if (stats) stats.error++;
          return false;
        }
      }

function _describeHotStats(stats) {
        if (!stats || !stats.scanned) return "";
        const parts = [];
        if (stats.country) parts.push(`${stats.country} sai quốc gia`);
        if (stats.year) parts.push(`${stats.year} sai năm`);
        if (stats.anime) parts.push(`${stats.anime} là hoạt hình`);
        if (stats.type) parts.push(`${stats.type} sai loại phim`);
        if (stats.noData || stats.error) parts.push(`${stats.noData + stats.error} lỗi tải dữ liệu`);
        if (!parts.length) return "";
        return `Đã kiểm tra ${stats.scanned} phim: ${parts.join(", ")}.`;
      }

document
        .getElementById("u-embed-url")
        .addEventListener("input", function (e) {
          let val = e.target.value.trim();
          const area = document.getElementById("embed-output-area");
          const codeBox = document.getElementById("u-embed-code");

          if (val !== "") {
            // Nếu dán nguyên thẻ iframe, tự lọc lấy src
            if (val.includes("<iframe")) {
              const match = val.match(/src="([^"]+)"/);
              if (match && match[1]) {
                val = match[1];
              }
            }
            if (codeBox) codeBox.value = `<iframe src="${val}" width="100%" height="450px" frameborder="0" allowfullscreen scrolling="no"></iframe>`;
            if (area) area.style.display = "block";
          } else {
            if (area) area.style.display = "none";
          }
        });

let editingId = null;

function openEditModal(id) {
        const m = MOVIES.find(x => x.id === id);
        if (m && m._epLoaded === false) {
          toast("⏳ Đang tải dữ liệu phim...");
          ensureEpisodes(m).then(() => {
            if (m._epLoaded === false) { toast("❌ Chưa tải được danh sách tập, vui lòng thử lại"); return; }
            _openEditModalCore(id);
          });
          return;
        }
        return _openEditModalCore(id);
      }

function _openEditModalCore(id) {
        const m = MOVIES.find(x => x.id === id);
        if (!m) return;
        editingId = id;

        document.getElementById("edit-modal-subtitle").textContent = m.title;
        document.getElementById("e-title").value = m.title || "";
        document.getElementById("e-title-en").value = m.titleEn || "";
        // Tự điền ô tìm kiếm OPhim bằng tên gốc (tiếng Anh) để import lại nhanh hơn
        document.getElementById("e-ophim-search-input").value = m.titleEn || m.title || "";
        document.getElementById("e-year").value = m.year || "";
        document.getElementById("e-rating").value = m.rating || "";
        document.getElementById("e-ep").value = m.ep || "";
setGenreWidget("e-genre-trigger","e-genre", m.genre || "");
        document.getElementById("e-country").value = m.country || "kr";
        document.getElementById("e-type").value = m.type || "movie";
        document.getElementById("e-sub").value = m.sub || "Vietsub";
        // Chất lượng badge (4K/HD) do admin đặt trước đó
        const _eq = document.getElementById("e-quality");
        if (_eq) _eq.value = (m.quality || "").toUpperCase();
        document.getElementById("e-desc").value = m.desc || "";
        document.getElementById("e-poster").value = m.poster || "";
        document.getElementById("e-backdrop").value = m.backdrop || "";
        // Hiện preview ảnh nếu có
        if (m.poster) editSetImage(m.poster, 'poster');
        else editClearImage('poster');
        if (m.backdrop) editSetImage(m.backdrop, 'backdrop');
        else editClearImage('backdrop');
        document.getElementById("e-embed-url").value = m.embedUrl || "";
        const eEmbed2 = document.getElementById("e-embed-url-2"); if (eEmbed2) eEmbed2.value = m.embedUrl2 || "";
        const eEmbed3 = document.getElementById("e-embed-url-3"); if (eEmbed3) eEmbed3.value = m.embedUrl3 || "";
        document.getElementById("e-m3u8-url").value = m.m3u8Url || "";

        // Liên kết nhiều phần
        document.getElementById("e-series-group").value = m.seriesGroup || "";
        document.getElementById("e-part-number").value = m.partNumber || "";
        // Hiển preview nhóm khi mở form sỿa
        setTimeout(function(){ if(m.seriesGroup) autoFillPartNumber('e'); }, 50);

        // Series fields
        const episodes = m.episodes || [];
        document.getElementById("e-total-ep").value = episodes.length || (m.totalEp || "");
        document.getElementById("e-current-ep").value = m.currentEp || "";
        document.getElementById("e-ep-status").value = m.epStatus || "Đang chiếu";

        editToggleType();

        // Load episodes
        const epList = document.getElementById("e-episode-list");
        epList.innerHTML = "";
        if (episodes.length > 0) {
          episodes.forEach((ep, i) => editAddEpisode(ep.name, ep.link, i + 1, ep.link2 || "", ep.link3 || ""));
        }

        // Load m3u8 episodes
        const m3u8Episodes = m.m3u8Episodes || [];
        const m3u8List = document.getElementById("e-episode-m3u8-list");
        m3u8List.innerHTML = "";
        if (m3u8Episodes.length > 0) {
          m3u8Episodes.forEach((ep, i) => editAddM3U8Episode(ep.name, ep.link, i + 1));
        }

        const bg = document.getElementById("edit-modal-bg");
        bg.style.display = "flex";
        document.body.style.overflow = "hidden";
      }

function closeEditModal() {
        document.getElementById("edit-modal-bg").style.display = "none";
        document.body.style.overflow = "";
        editingId = null;
      }

function editToggleType() {
        const type = document.getElementById("e-type").value;
        document.getElementById("e-movie-section").style.display = type === "movie" ? "block" : "none";
        document.getElementById("e-series-section").style.display = type === "series" ? "block" : "none";
      }

function editAddEpisode(name = "", link = "", idx = null, link2 = "", link3 = "") {
        const list = document.getElementById("e-episode-list");
        const epIdx = idx !== null ? idx : list.querySelectorAll(".e-ep-row").length + 1;
        const row = document.createElement("div");
        row.className = "e-ep-row ep-row";
        row.style.gridTemplateColumns = "44px 1fr 1fr 1fr 36px";
        row.innerHTML = `
          <div class="ep-num">Tập ${epIdx}</div>
          <input class="form-input e-ep-link" type="text" value="${link}" placeholder="Link embed tập ${epIdx} (Server 1)..." style="margin:0;font-size:13px"/>
          <input class="form-input e-ep-link2" type="text" value="${link2}" placeholder="Server 2 tập ${epIdx} (tùy chọn)..." style="margin:0;font-size:13px"/>
          <input class="form-input e-ep-link3" type="text" value="${link3}" placeholder="Server 3 tập ${epIdx} (tùy chọn)..." style="margin:0;font-size:13px"/>
          <button onclick="this.closest('.e-ep-row').remove()" style="background:#c0392b;color:#fff;border:none;border-radius:6px;width:32px;height:32px;cursor:pointer;font-size:16px;display:flex;align-items:center;justify-content:center;">✕</button>
        `;
        // Store ep name as data attribute
        row.dataset.epName = name || `Tập ${epIdx}`;
        list.appendChild(row);
      }

function editGenerateEpisodeList() {
        const total = parseInt(document.getElementById("e-total-ep").value) || 0;
        if (!total || total < 1) { toast("❗ Nhập tổng số tập trước"); return; }
        if (total > 200) { toast("❗ Tối đa 200 tập"); return; }

        // Embed list
        const list = document.getElementById("e-episode-list");
        const existingLinks = Array.from(list.querySelectorAll(".e-ep-row")).map(r => r.querySelector(".e-ep-link").value.trim());
        const existingLinks2 = Array.from(list.querySelectorAll(".e-ep-row")).map(r => { const l2 = r.querySelector(".e-ep-link2"); return l2 ? l2.value.trim() : ""; });
        const existingLinks3 = Array.from(list.querySelectorAll(".e-ep-row")).map(r => { const l3 = r.querySelector(".e-ep-link3"); return l3 ? l3.value.trim() : ""; });
        list.innerHTML = "";
        for (let i = 1; i <= total; i++) {
          editAddEpisode(`Tập ${i}`, existingLinks[i-1] || "", i, existingLinks2[i-1] || "", existingLinks3[i-1] || "");
        }

        // M3U8 list — sync luôn
        const m3u8List = document.getElementById("e-episode-m3u8-list");
        const existingM3u8Links = Array.from(m3u8List.querySelectorAll(".e-m3u8-ep-row")).map(r => r.querySelector(".e-m3u8-ep-link").value.trim());
        m3u8List.innerHTML = "";
        for (let i = 1; i <= total; i++) {
          editAddM3U8Episode(`Tập ${i}`, existingM3u8Links[i-1] || "", i);
        }

        toast(`✅ Đã tạo ${total} tập`);
      }

function editAddM3U8Episode(name = "", link = "", idx = null) {
        const list = document.getElementById("e-episode-m3u8-list");
        const epIdx = idx !== null ? idx : list.querySelectorAll(".e-m3u8-ep-row").length + 1;
        const row = document.createElement("div");
        row.className = "e-m3u8-ep-row ep-row";
        row.innerHTML = `
          <div class="ep-num">Tập ${epIdx}</div>
          <input class="form-input e-m3u8-ep-link" type="text" value="${link}" placeholder="https://cdn.example.com/ep${epIdx}.m3u8" style="margin:0;font-size:13px"/>
          <button onclick="this.closest('.e-m3u8-ep-row').remove()" style="background:#c0392b;color:#fff;border:none;border-radius:6px;width:32px;height:32px;cursor:pointer;font-size:16px;display:flex;align-items:center;justify-content:center;">✕</button>
        `;
        row.dataset.epName = name || `Tập ${epIdx}`;
        list.appendChild(row);
      }

function getEditEpisodes() {
        return Array.from(document.querySelectorAll("#e-episode-list .e-ep-row")).map((r, i) => {
          const l2 = r.querySelector(".e-ep-link2");
          const l3 = r.querySelector(".e-ep-link3");
          return {
            name: r.dataset.epName || `Tập ${i + 1}`,
            link: r.querySelector(".e-ep-link").value.trim(),
            link2: l2 ? l2.value.trim() : "",
            link3: l3 ? l3.value.trim() : "",
          };
        });
      }

function getEditM3U8Episodes() {
        return Array.from(document.querySelectorAll("#e-episode-m3u8-list .e-m3u8-ep-row")).map((r, i) => ({
          name: r.dataset.epName || `Tập ${i + 1}`,
          link: r.querySelector(".e-m3u8-ep-link").value.trim(),
        }));
      }

async function saveEditFilm() {
        if (!editingId) return;
        const title = document.getElementById("e-title").value.trim();
        if (!title) { toast("❗ Vui lòng nhập tên phim"); return; }

        const type = document.getElementById("e-type").value;
        const episodes = type === "series" ? getEditEpisodes() : [];
        const m3u8Episodes = type === "series" ? getEditM3U8Episodes() : [];
        // Form cũ chưa có ô thuyết minh -> giữ lại 3 link dub đã lưu theo số tập.
        {
          const old = MOVIES.find(x => String(x.id) === String(editingId));
          const part = old && old.partNumber || 0;
          const byKey = {};
          ((old && old.episodes) || []).forEach((e) => { if (e && e.name) byKey[_epKey(e.name, part)] = e; });
          episodes.forEach((e) => {
            const o = byKey[_epKey(e.name || "", part)];
            if (!o) return;
            ["linkDub", "link2Dub", "link3Dub", "m3u8Dub", "m3u8_2Dub", "m3u8_3Dub"].forEach((k) => { if (o[k]) e[k] = o[k]; });
          });
        }
        // Không fallback về episodes.length (số tập đang có) — để trống sẽ ra 4/4 khi phim đang chiếu.
        // Nếu admin bỏ trống -> giữ nguyên tổng tập cũ đã lưu của phim.
        const _prevTotalOfFilm = (MOVIES.find(x => x.id === editingId) || {}).totalEp || 0;
        const totalEp = type === "series" ? (parseInt(document.getElementById("e-total-ep").value) || _prevTotalOfFilm || null) : null;
        const currentEp = type === "series" ? (parseInt(document.getElementById("e-current-ep").value) || null) : null;
        const epStatus = type === "series" ? document.getElementById("e-ep-status").value : null;

        // Build ep display string
        let epDisplay = document.getElementById("e-ep").value.trim();
        if (type === "series" && totalEp) {
          const cur = currentEp || _extractEpNum(epDisplay) || episodes.filter(e => e.link).length;
          epDisplay = epStatus === "Hoàn thành" ? `Full ${totalEp} tập` : `Tập ${cur}/${totalEp}`;
        }

        // Form sửa cũ chưa có 6 ô embed -> giữ nguyên 3 link thuyết minh đã lưu.
        const _oldForDub = MOVIES.find(x => x.id === editingId) || {};
        const updated = {
          extra: _oldForDub.extra || {},
          embedUrlDub: _oldForDub.embedUrlDub || "",
          embedUrl2Dub: _oldForDub.embedUrl2Dub || "",
          embedUrl3Dub: _oldForDub.embedUrl3Dub || "",
          m3u8UrlDub: _oldForDub.m3u8UrlDub || "",
          title,
          titleEn: document.getElementById("e-title-en").value.trim(),
          year: document.getElementById("e-year").value.trim(),
          genre: document.getElementById("e-genre").value,
          country: document.getElementById("e-country").value,
          type,
          rating: document.getElementById("e-rating").value.trim() || "N/A",
          ep: epDisplay || (type === "movie" ? "Full" : "Đang cập nhật"),
          quality: document.getElementById("e-quality")?.value || "",
          sub: document.getElementById("e-sub").value,
          desc: document.getElementById("e-desc").value.trim(),
          poster: document.getElementById("e-poster").value.trim(),
          backdrop: document.getElementById("e-backdrop").value.trim() || null,
          embedUrl: document.getElementById("e-embed-url").value.trim() || null,
          embedUrl2: document.getElementById("e-embed-url-2")?.value.trim() || null,
          embedUrl3: document.getElementById("e-embed-url-3")?.value.trim() || null,
          m3u8Url: document.getElementById("e-m3u8-url").value.trim() || null,
          ophimSlug: _currentOPhimSlugEdit || (MOVIES.find(x => x.id === editingId)?.ophimSlug) || null,
          videoSource: type === "movie" ? "dual" : null,
          episodes,
          m3u8Episodes,
          totalEp,
          currentEp,
          epStatus,
          badge: type === "movie" ? "full" : "hd",
          uploaded: true,
          seriesGroup: document.getElementById("e-series-group").value.trim() || null,
          partNumber: parseInt(document.getElementById("e-part-number").value) || null,
        };

        const btn = document.querySelector("#edit-modal-bg button[onclick='saveEditFilm()']");
        if (btn) { btn.disabled = true; btn.textContent = "⏳ Đang lưu..."; }

        updateMovieToDB.lastError = "";
        const ok = await updateMovieToDB(editingId, updated);

        if (btn) { btn.disabled = false; btn.textContent = "💾 Lưu Thay Đổi"; }

        // Lưu thất bại: báo lỗi thật, giữ nguyên form để người dùng bấm lưu lại (không đóng modal, không báo ✅ giả)
        if (!ok) {
          toast("❌ Lưu thất bại: " + (updateMovieToDB.lastError || "Không xác định").toString().slice(0, 120));
          return;
        }

        // Cập nhật local
        const idx = MOVIES.findIndex(x => x.id === editingId);
        if (idx !== -1) {
          MOVIES[idx] = { ...MOVIES[idx], ...updated };
        }
        const idx2 = uploadedMovies.findIndex(x => x.id === editingId);
        if (idx2 !== -1) {
          uploadedMovies[idx2] = { ...uploadedMovies[idx2], ...updated };
        }

        // Chất lượng đang để "Tự động" -> tự dò từ nguồn SV3 ở chế độ nền
        if (!updated.quality) {
          const _local = MOVIES.find(x => x.id === editingId);
          if (_local) autoFillQuality(_local).then(q => { if (q) toast("🏷️ Chất lượng tự nhận diện: " + q); }).catch(() => {});
        }

        // Phim bộ đang chiếu mà tổng tập <= số tập hiện tại (4/4...) -> tự sửa từ nguồn ở nền.
        // Admin tự nhập tổng tập lớn hơn số tập hiện tại thì hàm tự bỏ qua (không đụng).
        if (updated.type === "series") {
          const _localT = MOVIES.find(x => x.id === editingId);
          if (_localT) autoFixTotalEp(_localT).then(t => { if (t) toast("🎞️ Đã tự sửa tổng số tập: " + t); }).catch(() => {});
        }

        renderManageList();
        if (typeof renderHeroManageList === "function") renderHeroManageList();
        toast(`✅ Đã cập nhật "${title}"!`);
        closeEditModal();
      }

async function editHandleImageFile(file, type) {
        if (!file) return;
        if (file.size > 20 * 1024 * 1024) { toast("❗ Ảnh quá lớn (tối đa 20MB)"); return; }
        toast("⏳ Đang upload ảnh...");
        const folder = type === "poster" ? "posters" : "backdrops";
        try {
          const { url, embedded } = await uploadOrEmbed(file, folder, type);
          editSetImage(url, type);
          if (type === "poster") document.getElementById("e-poster").value = url;
          else document.getElementById("e-backdrop").value = url;
          toast(embedded ? _EMBED_WARN : "✅ Upload ảnh thành công!");
        } catch (err) {
          console.warn("Upload ảnh (edit) lỗi:", err);
          toast("❌ Upload ảnh thất bại: " + err.message);
        } finally {
          const inp = document.getElementById("e-" + type + "-file");
          if (inp) inp.value = "";
        }
      }

function editHandleImageUrl(url, type) {
        if (!url) { editClearImage(type); return; }
        editSetImage(url, type);
      }

function editDropImage(e, type) {
        e.preventDefault();
        const dropEl = document.getElementById('e-' + type + '-drop');
        if (dropEl) dropEl.style.borderColor = 'var(--border)';
        const file = e.dataTransfer.files[0];
        if (file && file.type.startsWith('image/')) {
          editHandleImageFile(file, type);
        }
      }

function editSetImage(src, type) {
        const drop = document.getElementById("e-" + type + "-drop");
        const inner = document.getElementById("e-" + type + "-drop-inner");
        if (!drop || !inner) return;
        const icon = type === "poster" ? "🖼" : "🌅";
        inner.style.pointerEvents = "auto";
        inner.innerHTML = "";
        const img = document.createElement("img");
        img.src = src;
        img.style.cssText = "max-width:100%;max-height:120px;border-radius:6px;display:block;margin:auto;";
        const btn = document.createElement("button");
        btn.textContent = "✕";
        btn.style.cssText = "position:absolute;top:6px;right:6px;background:#c0392b;color:#fff;border:none;border-radius:50%;width:22px;height:22px;font-size:13px;cursor:pointer;pointer-events:auto;";
        btn.onclick = function(e) { e.stopPropagation(); editClearImage(type); };
        inner.appendChild(img);
        inner.appendChild(btn);
        drop.style.borderColor = "var(--accent)";
      }

function editClearImage(type) {

        const inner = document.getElementById('e-' + type + '-drop-inner');
        const drop = document.getElementById('e-' + type + '-drop');
        if (inner) {
          inner.innerHTML = '<div style="font-size:22px;">' + (type==='poster'?'🖼':'🌅') + '</div>'
            + '<div style="font-size:11px;color:var(--muted);margin-top:4px;">Kéo thả hoặc click</div>';
          inner.style.pointerEvents = 'none';
        }
        if (drop) drop.style.borderColor = 'var(--border)';
        const inp = document.getElementById('e-' + type);
        if (inp) inp.value = '';
        const fileInp = document.getElementById('e-' + type + '-file');
        if (fileInp) fileInp.value = '';
      }

const MOVIE_API_BASE = _cfg("movie_api", CFG_DEFAULTS.movie_api);

function _extractYearFromName(name) {
        const m = (name || "").match(/\((19|20)\d{2}\)\s*$/) || (name || "").match(/\b(19|20)\d{2}\b/);
        return m ? m[0].replace(/[()]/g, "").trim() : "";
      }

function _normalizeMovieListItem(it) {
        const totalEp = parseInt(it.total_episodes) || 0;
        const name = it.name || it.original_name || "";
        return {
          name,
          origin_name: it.original_name || "",
          slug: it.slug || "",
          thumb_url: it.thumb_url || it.poster_url || "",
          poster_url: it.poster_url || it.thumb_url || "",
          year: it.year || it.release_year || it.nam || _extractYearFromName(name) || "",
          type: totalEp > 1 ? "series" : "single",
          episode_current: it.current_episode || "",
          lang: it.language || "",
        };
      }

function _flattenNguonCCategory(category) {
        const genres = [], countries = [], years = [], statusTags = [];
        if (category && typeof category === "object") {
          Object.values(category).forEach((g) => {
            const groupName = normalizeStr(g?.group?.name || "");
            const list = g?.list || [];
            if (groupName.includes("the loai")) list.forEach((x) => genres.push({ name: x.name }));
            else if (groupName.includes("quoc gia")) list.forEach((x) => countries.push({ name: x.name }));
            else if (groupName.includes("nam")) list.forEach((x) => years.push(x.name));
            // Nhóm còn lại (thường tên "Định dạng") chứa các tag như "Phim bộ",
            // "Đang chiếu", "Hoàn Thành"... — gom hết vào statusTags để nhận biết
            // phim đang chiếu hay đã hoàn thành (dùng khi sắp xếp danh sách Hot).
            else list.forEach((x) => statusTags.push(x.name || ""));
          });
        }
        return { genres, countries, years, statusTags };
      }

async function fetchWithTimeout(url, ms = 12000) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), ms);
        try {
          return await fetch(url, { signal: controller.signal, cache: "no-store" });
        } finally {
          clearTimeout(timer);
        }
      }

const MovieAPI = {
        async search(keyword, limit) {
          try {
            const r = await fetchWithTimeout(`${MOVIE_API_BASE}/films/search?keyword=${encodeURIComponent(keyword)}`);
            const data = await r.json();
            console.log("[OPhim/NguonC] search raw response:", data); // DEBUG - xem Console (F12)
            let items = (data?.items || []).map(_normalizeMovieListItem);
            if (limit) items = items.slice(0, limit);
            return { data: { items } };
          } catch (e) {
            console.error("MovieAPI.search error:", e);
            return { data: { items: [] } };
          }
        },
        async latest(page) {
          try {
            const r = await fetchWithTimeout(`${MOVIE_API_BASE}/films/phim-moi-cap-nhat?page=${page || 1}`);
            if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText || ""}`.trim());
            const data = await r.json();
            const items = (data?.items || []).map(_normalizeMovieListItem);
            return { data: { items } };
          } catch (e) {
            console.error("MovieAPI.latest error:", e);
            // e.message thường là "Failed to fetch" khi bị chặn CORS hoặc mất mạng,
            // hoặc "HTTP 4xx/5xx..." khi API trả lỗi, hoặc "The user aborted..." khi timeout.
            return { data: { items: [] }, _error: e.message || "Lỗi không xác định" };
          }
        },
        async detail(slug, opts) {
          try {
            const r = await fetchWithTimeout(`${MOVIE_API_BASE}/film/${slug}`);
            let data = await r.json();
            // Số tập có link (server nhiều nhất) so với "tập hiện tại" mà chính API báo. Nếu thiếu -> có thể
            // đang nhận bản cache cũ của CDN -> thử lại tối đa 2 lần với tham số lạ để bỏ qua cache, lấy bản đầy đủ nhất.
            const _cntEps = (d) => Math.max(0, ...((d?.movie?.episodes || []).map((sv) => (sv.items || []).length)));
            const _wantEps = (d) => { const mm = String(d?.movie?.current_episode || "").match(/\d+/); return mm ? parseInt(mm[0]) : 0; };
            if (data?.movie && _cntEps(data) < _wantEps(data)) {
              for (let k = 0; k < 2 && _cntEps(data) < _wantEps(data); k++) {
                try {
                  const r2 = await fetchWithTimeout(`${MOVIE_API_BASE}/film/${slug}?_=${Date.now()}${k}`);
                  const d2 = await r2.json();
                  if (_cntEps(d2) > _cntEps(data)) data = d2;
                } catch (e) {}
              }
            }
            // minEps: nguồn khác (KKPhim) đã có nhiều tập hơn -> bản NguonC đang nhận rất có thể là cache cũ
            // (cả "tập hiện tại" lẫn danh sách tập đều cũ nên điều kiện ở trên không bắt được) -> thử lại bỏ cache, chờ dần.
            const _minEps = (opts && opts.minEps) || 0;
            if (data?.movie && _minEps && _cntEps(data) < _minEps) {
              for (let k = 0; k < 4 && _cntEps(data) < _minEps; k++) {
                await new Promise((res) => setTimeout(res, 1200 * (k + 1)));
                try {
                  const r3 = await fetchWithTimeout(`${MOVIE_API_BASE}/film/${slug}?nocache=${Date.now()}_${Math.random().toString(36).slice(2)}`);
                  const d3 = await r3.json();
                  if (_cntEps(d3) > _cntEps(data)) data = d3;
                } catch (e) {}
              }
            }
            const m = data?.movie;
            if (!m) return { movie: null, episodes: [] };
            const { genres, countries, years, statusTags } = _flattenNguonCCategory(m.category);
            const normStatus = statusTags.map(normalizeStr);
            // Nhận diện "đang chiếu" rộng hơn: một số phim có thể được nguồn
            // gắn nhãn khác nhau ("Đang chiếu", "Đang phát sóng", "Full HD" +
            // chưa đủ tập...) — chỉ khớp đúng cụm "dang chieu" trước đây dễ bỏ
            // sót, khiến phim mới ra tập vẫn không được ưu tiên lên đầu khi sắp xếp.
            const isAiring = normStatus.some((t) =>
              t.includes("dang chieu") || t.includes("dang phat song") || t.includes("dang cap nhat")
            );
            const movie = {
              name: m.name || "",
              origin_name: m.original_name || "",
              year: m.year || m.release_year || m.nam || years[0] || _extractYearFromName(m.name) || "",
              content: m.description || "",
              type: (parseInt(m.total_episodes) || 0) > 1 ? "series" : "single",
              thumb_url: m.thumb_url || m.poster_url || "",
              poster_url: m.poster_url || m.thumb_url || "",
              backdrop_url: m.poster_url || m.thumb_url || "",
              category: genres,
              country: countries,
              lang: m.language || "",
              episode_total: parseInt(m.total_episodes) || 0,
              episode_current: m.current_episode || "",
              isAiring,
              // Giữ lại để trình soạn thảo tự điền thời lượng / chất lượng / điểm TMDB / IMDb khi import.
              time: m.time || "",
              quality: m.quality || "",
              tmdb: m.tmdb || null,
              imdb: m.imdb || null,
            };
            // NguonC: mỗi server có { server_name, items:[{name, slug, embed, m3u8}] }
            const serverList = m.episodes || [];
            const episodes = serverList.map((sv) => ({
              server_name: sv.server_name || "Server #1",
              server_data: (sv.items || []).map((ep) => ({
                name: ep.name || "",
                slug: ep.slug || "",
                link_embed: ep.embed || "",
                link_m3u8: ep.m3u8 || "",
              })),
            }));
            return { movie, episodes };
          } catch (e) {
            console.error("MovieAPI.detail error:", e);
            return { movie: null, episodes: [] };
          }
        },
      };

const KKPHIM_API_BASE = _cfg("kkphim_api", CFG_DEFAULTS.kkphim_api);

const KKPhimAPI = {
        async search(keyword) {
          try {
            const r = await fetchWithTimeout(`${KKPHIM_API_BASE}/v1/api/tim-kiem?keyword=${encodeURIComponent(keyword)}`);
            const data = await r.json();
            console.log("[KKPhim] search raw response:", data); // DEBUG - xem Console (F12) để đối chiếu field
            const items = (data?.data?.items || []).map((m) => ({
              name: m.name || "",
              origin_name: m.origin_name || "",
              slug: m.slug || "",
              year: m.year || "",
              country: m.country || [],
              // LƯU Ý: KKPhim (phimapi.com) trả NGƯỢC so với NguonC/OPhim —
              // field "poster_url" của KKPhim mới là ảnh poster (dọc), còn
              // "thumb_url" của họ là ảnh backdrop/thumb (ngang). Vì thumbnail
              // preview trong danh sách kết quả cần ảnh poster (dọc) nên ưu
              // tiên lấy m.poster_url trước, fallback m.thumb_url.
              thumb_url: (() => {
                const raw = m.poster_url || m.thumb_url || "";
                return raw ? (raw.startsWith("http") ? raw : `https://phimimg.com/${raw}`) : "";
              })(),
              episode_current: m.episode_current || "",
            }));
            return { data: { items } };
          } catch (e) {
            console.error("KKPhimAPI.search error:", e);
            return { data: { items: [] }, _error: e.message };
          }
        },
        // Danh sách "phim mới cập nhật" của KKPhim (phimapi.com) — dùng để bộ
        // lọc "Phim Hot" quét được cả phim chỉ có bên KKPhim (trước đây chỉ
        // quét NguonC nên bỏ sót phim chỉ tồn tại ở KKPhim).
        async latest(page) {
          try {
            const r = await fetchWithTimeout(`${KKPHIM_API_BASE}/danh-sach/phim-moi-cap-nhat?page=${page || 1}`);
            if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText || ""}`.trim());
            const data = await r.json();
            console.log("[KKPhim] latest raw response:", data); // DEBUG - xem Console (F12)
            const rawItems = data?.items || data?.data?.items || [];
            const items = rawItems.map((m) => ({
              name: m.name || "",
              origin_name: m.origin_name || "",
              slug: m.slug || "",
              year: m.year || "",
              thumb_url: (() => {
                const raw = m.poster_url || m.thumb_url || "";
                return raw ? (raw.startsWith("http") ? raw : `https://phimimg.com/${raw}`) : "";
              })(),
              episode_current: m.episode_current || "",
              _src: "kk",
            }));
            return { data: { items } };
          } catch (e) {
            console.error("KKPhimAPI.latest error:", e);
            // Nếu route trên khác với thực tế bên phimapi.com, hàm này chỉ trả
            // mảng rỗng (không phá vỡ luồng quét NguonC hiện có) — xem Console
            // (F12) để biết lỗi cụ thể nếu phim KKPhim vẫn không xuất hiện.
            return { data: { items: [] }, _error: e.message || "Lỗi không xác định" };
          }
        },
        async detail(slug) {
          try {
            const r = await fetchWithTimeout(`${KKPHIM_API_BASE}/phim/${slug}`);
            const data = await r.json();
            console.log("[KKPhim] detail raw response:", data); // DEBUG - xem Console (F12) để đối chiếu field
            const m = data?.movie;
            if (!m) return { movie: null, episodes: [] };
            // LƯU Ý QUAN TRỌNG: KKPhim (phimapi.com) đặt tên 2 field ảnh NGƯỢC
            // so với NguonC/OPhim mà phần còn lại của code đang mặc định theo:
            //   - Toàn bộ code (NguonC/OPhim) coi field "thumb_url" = ảnh POSTER
            //     (dọc) và "poster_url" = ảnh BACKDROP/thumb (ngang).
            //   - Nhưng dữ liệu thật từ KKPhim thì "poster_url" của họ mới là
            //     ảnh poster (dọc), còn "thumb_url" của họ mới là ảnh backdrop
            //     (ngang) — tức là bị đảo ngược hoàn toàn.
            // => Phải LẤY NGƯỢC LẠI ở đây thì khi điền vào form (poster/backdrop)
            //    mới đúng ảnh, không bị lộn ảnh dọc/ngang cho nhau.
            const realPosterRaw = m.poster_url || m.thumb_url || "";   // ảnh poster THẬT (dọc) của KKPhim nằm ở field poster_url
            const realBackdropRaw = m.thumb_url || m.poster_url || ""; // ảnh backdrop THẬT (ngang) của KKPhim nằm ở field thumb_url
            const fixImg = (u) => (!u ? "" : (u.startsWith("http") ? u : `https://phimimg.com/${u}`));
            const epCurrentNorm = normalizeStr(m.episode_current || "");
            // KKPhim không có tag "Đang chiếu" riêng như NguonC, suy đoán qua chữ
            // trong "episode_current": có chữ "hoan tat"/"full" -> đã hoàn thành,
            // còn lại (VD "Tập 4") mà là phim bộ -> coi là đang chiếu.
            const isAiring = m.type !== "single" && !!epCurrentNorm && !epCurrentNorm.includes("hoan tat") && !epCurrentNorm.includes("full");
            const movie = {
              name: m.name || "",
              origin_name: m.origin_name || "",
              content: m.content || "",
              year: m.year || "",
              type: m.type === "single" ? "single" : "series",
              // Toàn bộ code còn lại (theo chuẩn NguonC/OPhim) coi movie.thumb_url = ảnh poster (dọc)
              // và movie.poster_url/backdrop_url = ảnh backdrop (ngang), nên map NGƯỢC lại so với field gốc của KKPhim ở trên.
              thumb_url: fixImg(realPosterRaw),
              poster_url: fixImg(realBackdropRaw),
              backdrop_url: fixImg(realBackdropRaw),
              category: m.category || [],
              country: m.country || [],
              lang: m.lang || "",
              episode_current: m.episode_current || "",
              // Không dùng số tập đang có làm tổng khi phim còn đang chiếu (gây 4/4 sai).
              // Nguồn thiếu episode_total -> để 0, các chỗ dùng sẽ tự bỏ qua.
              episode_total: parseInt(m.episode_total) || (/hoàn|full/i.test(m.episode_current || "") ? (data.episodes?.[0]?.server_data?.length || 0) : 0),
              // Chất lượng theo KKPhim (4K/HD...) — dùng để so sánh khi quét
              quality: m.quality || "",
              trailer_url: m.trailer_url || "",
              isAiring,
              // Giữ lại để trình soạn thảo tự điền thời lượng / điểm TMDB / IMDb khi import.
              time: m.time || "",
              tmdb: m.tmdb || null,
              imdb: m.imdb || null,
            };
            // KKPhim đã trả đúng dạng server_data sẵn, chỉ map lại field cho khớp tên
            const episodes = (data.episodes || []).map((sv) => ({
              server_name: sv.server_name || "KKPhim Server",
              server_data: (sv.server_data || []).map((ep) => ({
                name: ep.name || "",
                slug: ep.slug || "",
                link_embed: ep.link_embed || "",
                link_m3u8: ep.link_m3u8 || "",
              })),
            }));
            return { movie, episodes };
          } catch (e) {
            console.error("KKPhimAPI.detail error:", e);
            return { movie: null, episodes: [], _error: e.message };
          }
        },
      };

async function _kkPhimSearchAndPick(title, resultsElId, onPick, fallbackTitle) {
        const resultsEl = document.getElementById(resultsElId);
        if (!title) { toast("❗ Nhập tên phim trước khi lấy SV2 từ KKPhim"); return; }
        if (resultsEl) { resultsEl.innerHTML = '<div class="ophim-importing">⏳ Đang tìm trên KKPhim...</div>'; resultsEl.classList.add("show"); }
        try {
          // Tên đang có trong form (prefix "u" hoặc "e" lấy từ id ô kết quả) để so khớp
          const prefix = String(resultsElId || "").charAt(0);
          const yearVal = document.getElementById(prefix + "-year")?.value || "";
          const countryVal = _filmCtx(document.getElementById(prefix + "-country")?.value, document.getElementById(prefix + "-title-en")?.value);
          const names = [title, fallbackTitle, document.getElementById(prefix + "-title-en")?.value, document.getElementById(prefix + "-title")?.value];
          // Tìm cả bằng tên gốc LẪN tên Việt rồi gộp kết quả (trước đây chỉ thử tên thứ hai khi tên đầu ra 0 kết quả)
          const queries = _searchQueriesFor([title, fallbackTitle]);
          let items = [];
          for (const q of queries) {
            const r = await KKPhimAPI.search(q);
            (r?.data?.items || []).forEach((it) => { if (!items.some((x) => x.slug === it.slug)) items.push(it); });
            if (items.some((it) => _isSameFilm(names, yearVal, it, countryVal))) break; // đã có kết quả khớp, khỏi tìm thêm
          }
          if (!items.length) {
            toast("❌ Không tìm thấy phim này trên KKPhim");
            if (resultsEl) { resultsEl.innerHTML = ""; resultsEl.classList.remove("show"); }
            return;
          }
          // Đúng 1 phim khớp tên (+ năm) -> tự áp dụng. Còn lại (0 hoặc nhiều khớp) -> hiện danh sách cho admin chọn,
          // KHÔNG tự lấy kết quả đầu tiên nữa (nguyên nhân hay bị lấy nhầm phim).
          await _enrichCountryForCandidates(KKPhimAPI, items, names, yearVal);
          const exact = items.filter((it) => _isSameFilm(names, yearVal, it, countryVal));
          const _countryConfirmed = (it) => !countryVal.country || _countryCodesOf(it.country).has(countryVal.country);
          if (exact.length === 1 && _countryConfirmed(exact[0])) {
            if (resultsEl) { resultsEl.innerHTML = ""; resultsEl.classList.remove("show"); }
            await onPick(exact[0].slug);
          } else if (resultsEl) {
            const list = (exact.length ? exact : items.filter((it) => _countryCompatible(countryVal.country, it.country))).slice(0, 8);
            console.table(list.map((it) => ({ slug: it.slug, name: it.name, origin: it.origin_name, year: it.year, country: JSON.stringify(it.country) })));
            await _enrichItemsWithCountry(list, KKPhimAPI.detail); // hiện quốc gia cạnh mỗi kết quả để chọn đúng
            if (!list.length) {
              toast("❌ Không có phim cùng quốc gia trên KKPhim");
              resultsEl.innerHTML = ""; resultsEl.classList.remove("show");
              return;
            }
            resultsEl._onPick = onPick; // lưu tạm callback để dùng khi admin bấm chọn 1 kết quả
            resultsEl.innerHTML = list
              .map((m) => _renderOphimResultItemHTML(m, `_kkPhimPickResult('${resultsElId}','${m.slug}')`, "KKPhim"))
              .join("");
            if (!exact.length) toast("⚠️ Không có phim khớp hẳn tên trên KKPhim — hãy chọn đúng phim trong danh sách");
          }
        } catch (e) {
          console.error("_kkPhimSearchAndPick error:", e);
          toast("❌ Lỗi tìm KKPhim: " + e.message);
          if (resultsEl) { resultsEl.innerHTML = ""; resultsEl.classList.remove("show"); }
        }
      }

async function searchSV1FromNguonC(prefix, isSeries) {
        prefix = prefix || "e";
        const kwEl = document.getElementById(prefix + (isSeries ? "-sv1-keyword" : "-sv1-keyword-single"));
        const resultsEl = document.getElementById(prefix + (isSeries ? "-sv1-ep-results" : "-sv1-results"));
        if (!resultsEl) return;
        const typed = (kwEl?.value || "").trim();
        const titleEn = (document.getElementById(prefix + "-title-en")?.value || "").trim();
        const titleVi = (document.getElementById(prefix + "-title")?.value || "").trim();
        const queries = typed ? [typed] : _searchQueriesFor([titleEn, titleVi]);
        if (!queries.length) { toast("❗ Nhập từ khóa hoặc tên phim trước khi tìm SV1"); return; }
        resultsEl.innerHTML = '<div class="ophim-importing">⏳ Đang tìm trên NguonC...</div>';
        resultsEl.classList.add("show");
        try {
          let items = [];
          for (const q of queries) {
            const r = await MovieAPI.search(q, 12);
            (r?.data?.items || []).forEach((it) => { if (!items.some((x) => x.slug === it.slug)) items.push(it); });
          }
          items = items.slice(0, 10);
          if (!items.length) {
            toast("❌ Không tìm thấy phim trên NguonC (nếu nghi bị chặn mạng, thử đổi từ khóa hoặc mạng khác)");
            resultsEl.innerHTML = ""; resultsEl.classList.remove("show");
            return;
          }
          await _enrichItemsWithCountry(items, MovieAPI.detail); // hiện quốc gia + năm cạnh mỗi kết quả
          resultsEl._onPick = (slug) => _applySV1FromNguonC(prefix, isSeries, slug);
          resultsEl.innerHTML = items
            .map((m) => _renderOphimResultItemHTML(m, `_kkPhimPickResult('${resultsElId_(resultsEl)}','${m.slug}')`, "NguonC"))
            .join("");
        } catch (e) {
          console.error("searchSV1FromNguonC error:", e);
          toast("❌ Lỗi tìm NguonC: " + e.message);
          resultsEl.innerHTML = ""; resultsEl.classList.remove("show");
        }
      }

function resultsElId_(el) { return el.id; }

async function _applySV1FromNguonC(prefix, isSeries, slug) {
        try {
          const data = await MovieAPI.detail(slug);
          if (!data?.movie) { toast("❌ Không lấy được dữ liệu từ NguonC"); return; }
          const mv = data.movie;
          // Cảnh báo (không chặn cứng, vì bạn chủ động chọn) nếu khác quốc gia với ô "Quốc gia" của form
          const mine = document.getElementById(prefix + "-country")?.value || "";
          const codes = _countryCodesOf(mv.country);
          const label = (mv.country || []).map((c) => c.name).join(", ") || "không rõ quốc gia";
          const info = `${mv.name || "?"} (${mv.origin_name || "?"}, ${mv.year || "?"}, ${label})`;
          if (mine && codes.size && !codes.has(mine)) {
            if (!window.confirm(`⚠️ Phim này khác quốc gia với phim đang sửa:\n${info}\n\nVẫn điền SV1?`)) return;
          }
          const serverData = pickVietsubServerData(data.episodes || []);
          if (!serverData.length) { toast("⚠️ Phim này trên NguonC chưa có link"); return; }

          if (!isSeries) {
            const ep = serverData[0];
            const embedEl = document.getElementById(prefix + "-embed-url");
            const m3u8El = document.getElementById(prefix + "-m3u8-url");
            if (embedEl && ep.link_embed) embedEl.value = ep.link_embed;
            if (m3u8El && ep.link_m3u8) m3u8El.value = ep.link_m3u8;
            toast(`✅ Đã lấy link SV1 từ NguonC: ${info}`);
            return;
          }

          const list = document.getElementById("e-episode-list");
          const m3uList = document.getElementById("e-episode-m3u8-list");
          let filled = 0, added = 0;
          serverData.forEach((ep, i) => {
            const name = ep.name || ("Tập " + (i + 1));
            const key = _epKey(name);
            let rows = Array.from(list.querySelectorAll(".e-ep-row"));
            let row = rows.find((r) => _epKey(r.dataset.epName || "") === key);
            if (!row) { editAddEpisode(name, "", i + 1, "", ""); rows = Array.from(list.querySelectorAll(".e-ep-row")); row = rows[rows.length - 1]; added++; }
            if (ep.link_embed) { row.querySelector(".e-ep-link").value = ep.link_embed; filled++; }
            if (ep.link_m3u8 && m3uList) {
              const mrows = Array.from(m3uList.querySelectorAll(".e-m3u8-ep-row"));
              const mrow = mrows.find((r) => _epKey(r.dataset.epName || "") === key);
              if (mrow) mrow.querySelector(".e-m3u8-ep-link").value = ep.link_m3u8;
              else editAddM3U8Episode(name, ep.link_m3u8, i + 1);
            }
          });
          // Cập nhật "Tập hiện có" / tổng số tập nếu nguồn có nhiều tập hơn
          const curEl = document.getElementById("e-current-ep");
          const totEl = document.getElementById("e-total-ep");
          const dispEl = document.getElementById("e-ep");
          const maxLinked = Math.max(0, ...Array.from(list.querySelectorAll(".e-ep-row")).map((r, i) => (r.querySelector(".e-ep-link").value.trim() ? (_extractEpNum(r.dataset.epName || "") || i + 1) : 0)));
          if (curEl && maxLinked > (parseInt(curEl.value) || 0)) curEl.value = maxLinked;
          if (totEl && (parseInt(curEl && curEl.value) || 0) > (parseInt(totEl.value) || 0)) totEl.value = curEl.value;
          if (dispEl && totEl && parseInt(totEl.value)) dispEl.value = `Tập ${(parseInt(curEl && curEl.value) || maxLinked)}/${parseInt(totEl.value)}`;
          toast(filled ? `✅ Đã điền SV1 cho ${filled} tập từ NguonC${added ? ` (thêm ${added} dòng tập mới)` : ""}: ${info}` : "⚠️ NguonC không có link embed cho các tập này");
        } catch (e) {
          console.error("_applySV1FromNguonC error:", e);
          toast("❌ Lỗi: " + e.message);
        }
      }

async function _kkPhimPickResult(resultsElId, slug) {
        const resultsEl = document.getElementById(resultsElId);
        const onPick = resultsEl && resultsEl._onPick;
        if (resultsEl) { resultsEl.innerHTML = ""; resultsEl.classList.remove("show"); }
        if (onPick) await onPick(slug);
      }

function _getKKPhimSearchTitle(prefix) {
        const titleEn = (document.getElementById(prefix + "-title-en")?.value || "").trim();
        const titleVi = (document.getElementById(prefix + "-title")?.value || "").trim();
        return titleEn || titleVi;
      }

async function fetchSV2SingleFromKKPhim(prefix) {
        const title = _getKKPhimSearchTitle(prefix);
        const titleVi = (document.getElementById(prefix + "-title")?.value || "").trim();
        await _kkPhimSearchAndPick(title, prefix + "-sv2-results", async (slug) => {
          try {
            const data = await KKPhimAPI.detail(slug);
            if (!data?.movie) { toast("❌ Không lấy được dữ liệu từ KKPhim"); return; }
            if (!_guardFilmCountry(prefix, data.movie, "KKPhim")) return;
            const serverData = pickVietsubServerData(data?.episodes || []);
            const link = serverData[0]?.link_embed || "";
            if (!link) { toast("⚠️ Phim này trên KKPhim chưa có link embed"); return; }
            const embed2 = document.getElementById(prefix + "-embed-url-2");
            if (embed2) embed2.value = link;
            toast(`✅ Đã lấy link SV2 từ KKPhim: ${data.movie.name} (${data.movie.origin_name || "?"}, ${data.movie.year || "?"})`);
          } catch (e) {
            console.error("fetchSV2SingleFromKKPhim error:", e);
            toast("❌ Lỗi: " + e.message);
          }
        }, titleVi);
      }

async function fetchSV2SeriesFromKKPhim(prefix) {
        const title = _getKKPhimSearchTitle(prefix);
        const titleVi = (document.getElementById(prefix + "-title")?.value || "").trim();
        await _kkPhimSearchAndPick(title, prefix + "-sv2-ep-results", async (slug) => {
          try {
            const data = await KKPhimAPI.detail(slug);
            if (!data?.movie) { toast("❌ Không lấy được dữ liệu từ KKPhim"); return; }
            if (!_guardFilmCountry(prefix, data.movie, "KKPhim")) return;
            const serverData = pickVietsubServerData(data?.episodes || []);
            if (!serverData.length) { toast("⚠️ Phim này trên KKPhim chưa có link embed"); return; }
            // Tổng số tập: KKPhim thường có tổng thật (vd 12) trong khi NguonC chỉ trả số tập đang có (2)
            {
              const kkTotal = parseInt(data.movie.episode_total) || 0;
              const totEl0 = document.getElementById(prefix + "-total-ep");
              const stEl0 = document.getElementById(prefix + "-ep-status");
              const curEl0 = document.getElementById(prefix + "-current-ep");
              const ongoing0 = !stEl0 || stEl0.value !== "Hoàn thành";
              if (ongoing0 && totEl0 && kkTotal > (parseInt(totEl0.value) || 0)) {
                totEl0.value = kkTotal;
                const disp0 = document.getElementById("e-ep");
                if (prefix === "e" && disp0) disp0.value = `Tập ${(parseInt(curEl0 && curEl0.value) || serverData.length)}/${kkTotal}`;
              }
            }
            const rowSelector = prefix === "e" ? "#e-episode-list .e-ep-row" : "#u-ep-list .u-ep-row";
            const link2Class = prefix === "e" ? ".e-ep-link2" : ".u-ep-link2";
            let rows = document.querySelectorAll(rowSelector);
            if (!rows.length) { toast("❗ Chưa có danh sách tập nào để điền, hãy tạo danh sách tập trước."); return; }
            // KKPhim có tập mới hơn nguồn SV1 -> thêm các dòng tập còn thiếu (SV1 trống, điền SV2)
            if (serverData.length > rows.length) {
              for (let i = rows.length; i < serverData.length; i++) {
                if (prefix === "e") editAddEpisode(serverData[i].name || ("Tập " + (i + 1)), "", i + 1, "");
                else uploadAddEpisode(i + 1, "", "");
              }
              rows = document.querySelectorAll(rowSelector);
              const curEl = document.getElementById(prefix + "-current-ep");
              if (curEl && (parseInt(curEl.value) || 0) < serverData.length) curEl.value = serverData.length;
              const dispEl = document.getElementById("e-ep");
              const totEl = document.getElementById(prefix + "-total-ep");
              if (prefix === "e" && dispEl && totEl && parseInt(totEl.value)) dispEl.value = `Tập ${serverData.length}/${parseInt(totEl.value)}`;
            }
            // Căn theo SỐ TẬP chứ không theo vị trí (trước đây KKPhim thiếu 1 tập là
            // toàn bộ link SV2 bị lệch sang tập khác).
            let filled = 0;
            const rowList = Array.from(rows);
            const rowEps = rowList.map((row, i) => ({
              name: row.dataset.epName || (row.querySelector(".e-ep-name, .u-ep-name")?.value || "") || ("Tập " + (i + 1)),
            }));
            const aligned = _alignLink2(rowEps, serverData);
            rowList.forEach((row, i) => {
              const l2 = row.querySelector(link2Class);
              const link = aligned[i];
              if (l2 && link) { l2.value = link; filled++; }
            });
            toast(filled ? `✅ Đã điền SV2 cho ${filled} tập từ KKPhim: ${data.movie.name} (${data.movie.origin_name || "?"}, ${data.movie.year || "?"})` : "⚠️ Không khớp được tập nào (số tập KKPhim có thể khác)");
          } catch (e) {
            console.error("fetchSV2SeriesFromKKPhim error:", e);
            toast("❌ Lỗi: " + e.message);
          }
        }, titleVi);
      }

const VODPHIM_API_BASE = _cfg("vodphim_api", CFG_DEFAULTS.vodphim_api);

const VodPhimAPI = {
        async search(keyword) {
          try {
            const r = await fetchWithTimeout(`${VODPHIM_API_BASE}/tim-kiem?q=${encodeURIComponent(keyword)}&page=1&limit=24`);
            const data = await r.json();
            console.log("[VodPhim] search raw response:", data); // DEBUG - xem Console (F12)
            const items = (data?.items || []).map((m) => ({
              name: m.name || "",
              origin_name: m.origin_name || "",
              slug: m.slug || "",
              year: m.year || "",
              country: m.country || [],
              thumb_url: m.poster_url || m.thumb_url || "",
              episode_current: m.episode_current || "",
              _src: "vp",
            }));
            return { data: { items } };
          } catch (e) {
            console.error("VodPhimAPI.search error:", e);
            return { data: { items: [] }, _error: e.message };
          }
        },
        async detail(slug) {
          try {
            const r = await fetchWithTimeout(`${VODPHIM_API_BASE}/phim/${encodeURIComponent(slug)}`);
            const data = await r.json();
            console.log("[VodPhim] detail raw response:", data); // DEBUG - xem Console (F12)
            const m = data?.movie;
            if (!m) return { movie: null, episodes: [] };
            const isSingle = m.type === "single" || m.type === "movie" || m.type === "theater";
            const movie = {
              name: m.name || "",
              origin_name: m.origin_name || "",
              content: m.content || "",
              year: m.year || "",
              type: isSingle ? "single" : "series",
              // VodPhim đặt tên 2 field ảnh NGƯỢC chuẩn (giống KKPhim): poster_url = ảnh dọc, thumb_url = ảnh ngang.
              // Code còn lại coi thumb_url = poster (dọc), backdrop_url/poster_url = ảnh ngang -> đảo lại ở đây.
              thumb_url: m.poster_url || m.thumb_url || "",
              poster_url: m.thumb_url || m.poster_url || "",
              backdrop_url: m.thumb_url || m.poster_url || "",
              lang: m.lang || "",
              country: m.country || [],
              // VodPhim trả category dạng [{ name, slug }] như KKPhim; thiếu field này
              // khiến edApplyMeta() không điền được thể loại khi import cả phim.
              category: m.category || [],
              episode_current: m.episode_current || "",
              // Giống KKPhim: chỉ dùng số tập đang có làm tổng khi phim đã hoàn thành
              episode_total: parseInt(m.episode_total) || (/hoàn|full/i.test(m.episode_current || "") ? (data.episodes?.[0]?.server_data?.length || 0) : 0),
              // Chất lượng nguồn SV3 (4K / HD) — nguồn duy nhất có bản 4K
              quality: m.quality || "",
              // Giữ lại để trình soạn thảo tự điền thời lượng / điểm TMDB / IMDb khi import.
              time: m.time || "",
              tmdb: m.tmdb || (m.tmdb_id ? { id: m.tmdb_id, type: "tv" } : null),
              imdb: m.imdb || null,
              season: m.season || "",
            };
            const episodes = (data.episodes || []).map((sv) => ({
              server_name: sv.server_name || "VodPhim Server",
              server_data: (sv.server_data || []).map((ep) => ({
                // "filename" dạng "Tập 1" (đẹp hơn "name" = "1"); _epKey vẫn khớp được theo số tập
                name: ep.filename || ep.name || "",
                slug: ep.slug || "",
                link_embed: ep.link_embed || "",
                link_m3u8: "",
              })),
            }));
            return { movie, episodes };
          } catch (e) {
            console.error("VodPhimAPI.detail error:", e);
            return { movie: null, episodes: [], _error: e.message };
          }
        },
      };

async function _vodPhimSearchAndPick(title, resultsElId, onPick, fallbackTitle) {
        const resultsEl = document.getElementById(resultsElId);
        if (!title) { toast("❗ Nhập tên phim trước khi lấy SV3 từ VodPhim"); return; }
        if (resultsEl) { resultsEl.innerHTML = '<div class="ophim-importing">⏳ Đang tìm trên VodPhim...</div>'; resultsEl.classList.add("show"); }
        try {
          const prefix = String(resultsElId || "").charAt(0);
          const yearVal = document.getElementById(prefix + "-year")?.value || "";
          const countryVal = _filmCtx(document.getElementById(prefix + "-country")?.value, document.getElementById(prefix + "-title-en")?.value);
          const names = [title, fallbackTitle, document.getElementById(prefix + "-title-en")?.value, document.getElementById(prefix + "-title")?.value];
          const queries = _searchQueriesFor([title, fallbackTitle]);
          let items = [];
          for (const q of queries) {
            const r = await VodPhimAPI.search(q);
            (r?.data?.items || []).forEach((it) => { if (!items.some((x) => x.slug === it.slug)) items.push(it); });
            if (items.some((it) => _isSameFilm(names, yearVal, it, countryVal))) break;
          }
          if (!items.length) {
            toast("❌ Không tìm thấy phim này trên VodPhim");
            if (resultsEl) { resultsEl.innerHTML = ""; resultsEl.classList.remove("show"); }
            return;
          }
          await _enrichCountryForCandidates(VodPhimAPI, items, names, yearVal);
          const exact = items.filter((it) => _isSameFilm(names, yearVal, it, countryVal));
          const _countryConfirmed = (it) => !countryVal.country || _countryCodesOf(it.country).has(countryVal.country);
          if (exact.length === 1 && _countryConfirmed(exact[0])) {
            if (resultsEl) { resultsEl.innerHTML = ""; resultsEl.classList.remove("show"); }
            await onPick(exact[0].slug);
          } else if (resultsEl) {
            const list = (exact.length ? exact : items.filter((it) => _countryCompatible(countryVal.country, it.country))).slice(0, 8);
            console.table(list.map((it) => ({ slug: it.slug, name: it.name, origin: it.origin_name, year: it.year, country: JSON.stringify(it.country) })));
            await _enrichItemsWithCountry(list, VodPhimAPI.detail);
            if (!list.length) {
              toast("❌ Không có phim cùng quốc gia trên VodPhim");
              resultsEl.innerHTML = ""; resultsEl.classList.remove("show");
              return;
            }
            resultsEl._onPick = onPick;
            resultsEl.innerHTML = list
              .map((m) => _renderOphimResultItemHTML(m, `_kkPhimPickResult('${resultsElId}','${m.slug}')`, "VodPhim"))
              .join("");
            if (!exact.length) toast("⚠️ Không có phim khớp hẳn tên trên VodPhim — hãy chọn đúng phim trong danh sách");
          }
        } catch (e) {
          console.error("_vodPhimSearchAndPick error:", e);
          toast("❌ Lỗi tìm VodPhim: " + e.message);
          if (resultsEl) { resultsEl.innerHTML = ""; resultsEl.classList.remove("show"); }
        }
      }

async function fetchSV3SingleFromVodPhim(prefix) {
        const title = _getKKPhimSearchTitle(prefix);
        const titleVi = (document.getElementById(prefix + "-title")?.value || "").trim();
        await _vodPhimSearchAndPick(title, prefix + "-sv3-results", async (slug) => {
          try {
            const data = await VodPhimAPI.detail(slug);
            if (!data?.movie) { toast("❌ Không lấy được dữ liệu từ VodPhim"); return; }
            if (!_guardFilmCountry(prefix, data.movie, "VodPhim")) return;
            const serverData = pickVietsubServerData(data?.episodes || []);
            const link = serverData[0]?.link_embed || "";
            if (!link) { toast("⚠️ Phim này trên VodPhim chưa có link embed"); return; }
            const embed3 = document.getElementById(prefix + "-embed-url-3");
            if (embed3) embed3.value = link;
            toast("✅ Đã lấy link SV3 từ VodPhim!");
          } catch (e) {
            console.error("fetchSV3SingleFromVodPhim error:", e);
            toast("❌ Lỗi: " + e.message);
          }
        }, titleVi);
      }

async function fetchSV3SeriesFromVodPhim(prefix) {
        const title = _getKKPhimSearchTitle(prefix);
        const titleVi = (document.getElementById(prefix + "-title")?.value || "").trim();
        await _vodPhimSearchAndPick(title, prefix + "-sv3-ep-results", async (slug) => {
          try {
            const data = await VodPhimAPI.detail(slug);
            if (!data?.movie) { toast("❌ Không lấy được dữ liệu từ VodPhim"); return; }
            if (!_guardFilmCountry(prefix, data.movie, "VodPhim")) return;
            const serverData = pickVietsubServerData(data?.episodes || []);
            if (!serverData.length) { toast("⚠️ Phim này trên VodPhim chưa có link embed"); return; }
            const rowSelector = prefix === "e" ? "#e-episode-list .e-ep-row" : "#u-ep-list .u-ep-row";
            const link3Class = prefix === "e" ? ".e-ep-link3" : ".u-ep-link3";
            const getRowEps = () => Array.from(document.querySelectorAll(rowSelector)).map((row, i) => ({
              row,
              name: prefix === "e"
                ? (row.dataset.epName || ("Tập " + (i + 1)))
                : ((row.querySelector(".u-ep-name")?.value || "").trim() || ("Tập " + (i + 1))),
            }));
            let rowEps = getRowEps();
            if (!rowEps.length) { toast("❗ Chưa có danh sách tập nào để điền, hãy tạo danh sách tập trước."); return; }
            // Tổng số tập: nếu VodPhim có tổng lớn hơn và phim còn đang chiếu -> cập nhật
            {
              const vpTotal = parseInt(data.movie.episode_total) || 0;
              const totEl0 = document.getElementById(prefix + "-total-ep");
              const stEl0 = document.getElementById(prefix + "-ep-status");
              const curEl0 = document.getElementById(prefix + "-current-ep");
              const ongoing0 = !stEl0 || stEl0.value !== "Hoàn thành";
              if (ongoing0 && totEl0 && vpTotal > (parseInt(totEl0.value) || 0)) {
                totEl0.value = vpTotal;
                const disp0 = document.getElementById("e-ep");
                if (prefix === "e" && disp0) disp0.value = `Tập ${(parseInt(curEl0 && curEl0.value) || serverData.length)}/${vpTotal}`;
              }
            }
            // VodPhim có tập mới hơn -> thêm dòng còn thiếu (so khớp theo SỐ TẬP)
            const haveKeys = new Set(rowEps.map((x) => _epKey(x.name)));
            let added = 0;
            serverData.forEach((ep, i) => {
              const nm = ep.name || ("Tập " + (i + 1));
              const k = _epKey(nm);
              if (haveKeys.has(k)) return;
              haveKeys.add(k);
              const idx = rowEps.length + added + 1;
              if (prefix === "e") editAddEpisode(nm, "", idx, "", "");
              else {
                uploadAddEpisode(idx, "", "", "");
                const rs = document.querySelectorAll(rowSelector);
                const ni = rs[rs.length - 1] && rs[rs.length - 1].querySelector(".u-ep-name");
                if (ni) ni.value = nm;
              }
              added++;
            });
            if (added) {
              const maxNum = Math.max(...serverData.map((ep, i) => _extractEpNum(ep.name) || (i + 1)));
              const curEl = document.getElementById(prefix + "-current-ep");
              if (curEl && (parseInt(curEl.value) || 0) < maxNum) curEl.value = maxNum;
              const dispEl = document.getElementById("e-ep");
              const totEl = document.getElementById(prefix + "-total-ep");
              if (prefix === "e" && dispEl && totEl && parseInt(totEl.value)) dispEl.value = `Tập ${maxNum}/${parseInt(totEl.value)}`;
            }
            rowEps = getRowEps();
            const aligned = _alignLink2(rowEps.map((x) => ({ name: x.name })), serverData);
            let filled = 0;
            rowEps.forEach((x, i) => {
              const l3 = x.row.querySelector(link3Class);
              if (l3 && aligned[i]) { l3.value = aligned[i]; filled++; }
            });
            toast(filled ? `✅ Đã điền SV3 cho ${filled} tập từ VodPhim!` : "⚠️ Không khớp được tập nào (số tập VodPhim có thể khác)");
          } catch (e) {
            console.error("fetchSV3SeriesFromVodPhim error:", e);
            toast("❌ Lỗi: " + e.message);
          }
        }, titleVi);
      }

async function importKKPhimAsPrimary(slug, prefix) {
        console.log("[Import] importKKPhimAsPrimary được gọi với slug:", slug, "prefix:", prefix); // DEBUG
        const res = document.getElementById(prefix === "e" ? "e-ophim-results" : "ophim-results");
        if (res) { res.innerHTML = '<div class="ophim-importing">⏳ Đang lấy thông tin phim...</div>'; }
        try {
          const data = await KKPhimAPI.detail(slug);
          console.log("[Import] KKPhimAPI.detail trả về:", data); // DEBUG
          const m = data?.movie;
          const eps = data?.episodes || [];
          if (!m) { toast("❌ Không lấy được dữ liệu phim từ KKPhim"); return; }
          const serverEpsData = pickVietsubServerData(eps);

          if (prefix === "e") {
            document.getElementById("e-title").value = m.name || "";
            document.getElementById("e-title-en").value = m.origin_name || "";
            document.getElementById("e-year").value = m.year || "";
            document.getElementById("e-desc").value = (m.content || "").replace(/<[^>]*>/g, "");
            if (m.thumb_url) { document.getElementById("e-poster").value = m.thumb_url; editHandleImageUrl(m.thumb_url, "poster"); }
            if (m.backdrop_url || m.poster_url) { const bd = m.backdrop_url || m.poster_url; document.getElementById("e-backdrop").value = bd; editHandleImageUrl(bd, "backdrop"); }
            const countryVal = COUNTRY_MAP[(m.country?.[0]?.name || "").toLowerCase()] || "";
            if (countryVal) document.getElementById("e-country").value = countryVal;
            const genres = (m.category || []).map(g => GENRE_IMPORT_MAP[(g.name || "").toLowerCase()]).filter(Boolean);
            if (genres.length) setGenreWidget("e-genre-trigger", "e-genre", genres.join(","));
            const lang = subFromLang(m.lang);
            const subSel = document.getElementById("e-sub");
            if (lang) subSel.value = lang;

            const isMovie = m.type === "single";
            document.getElementById("e-type").value = isMovie ? "movie" : "series";

            if (!isMovie) {
              // Giống form thêm: không dùng số tập đang có làm tổng khi phim còn đang chiếu
              const _srcTotalE = parseInt(m.episode_total) || 0;
              const _doneE = /hoàn|full/i.test(m.episode_current || "");
              document.getElementById("e-total-ep").value = _srcTotalE || (_doneE ? serverEpsData.length : "") || "";
              const curNum = _extractEpNum(m.episode_current);
              document.getElementById("e-current-ep").value = curNum || "";
              const curEp = (m.episode_current || "").toLowerCase();
              document.getElementById("e-ep-status").value = (curEp.includes("hoàn") || curEp.includes("full")) ? "Hoàn thành" : "Đang chiếu";

              // Gộp với dữ liệu tập đã có sẵn: giữ nguyên Server 2 admin đã tự
              // điền/sửa tay trước đó, chỉ cập nhật SV1 (tên tập) từ KKPhim.
              // KKPhim chỉ dùng để lấy TÊN TẬP (đặt số tập đúng), KHÔNG điền link
              // vào SV1 vì phim này chưa chắc có trên NguonC (SV1 = nguồn NguonC).
              // Chỉ khi Sync sau này tìm thấy phim trên NguonC thì SV1 mới có link.
              // Vì phim chỉ có ở KKPhim nên link KKPhim được điền vào SV2 luôn
              // (không ghi đè nếu tập đó đã có SV2 do admin tự điền/sửa trước đó).
              // Không đụng tới M3U8 (đã bỏ tính năng này khỏi form).
              const oldEmbedEps = getEditEpisodes();
              const newEmbedEps = serverEpsData.map((ep, i) => ({ name: ep.name || `Tập ${i + 1}`, link: "" }));
              const newLink2Eps = serverEpsData.map((ep) => ep.link_embed || "");
              const mergedEmbed = mergeEpisodes(oldEmbedEps, newEmbedEps, newLink2Eps);

              const embedList = document.getElementById("e-episode-list");
              embedList.innerHTML = "";
              mergedEmbed.forEach((ep, i) => editAddEpisode(ep.name, ep.link, i + 1, ep.link2 || "", ep.link3 || ""));
            } else {
              // Phim lẻ: để trống SV1 embed — lý do tương tự phía trên.
              // Vì phim chỉ có ở KKPhim nên link đó được điền vào SV2 luôn.
              // Không đụng tới M3U8 (đã bỏ tính năng này khỏi form).
              document.getElementById("e-embed-url").value = "";
              const first = serverEpsData[0];
              const e2 = document.getElementById("e-embed-url-2");
              if (e2 && !e2.value && first?.link_embed) e2.value = first.link_embed;
            }
            if (res) { res.classList.remove("show"); res.innerHTML = ""; }
            const si = document.getElementById("e-title"); // giữ nguyên ô tên, không xoá
            toast("✅ Đã import từ KKPhim! SV1 để trống (phim chưa có ở NguonC), đã điền SV2. Sync sau sẽ tự điền SV1 khi có trên NguonC.");
          } else {
            document.getElementById("u-title").value = m.name || "";
            document.getElementById("u-title-en").value = m.origin_name || "";
            document.getElementById("u-year").value = m.year || "";
            document.getElementById("u-rating").value = "";
            document.getElementById("u-desc").value = (m.content || "").replace(/<[^>]*>/g, "");
            if (m.thumb_url) { document.getElementById("u-poster-url").value = m.thumb_url; handlePosterUrl(m.thumb_url); }
            if (m.backdrop_url || m.poster_url) { const bd = m.backdrop_url || m.poster_url; document.getElementById("u-backdrop-url").value = bd; handleBackdropUrl(bd); }
            const countryVal = COUNTRY_MAP[(m.country?.[0]?.name || "").toLowerCase()] || "";
            const cSel = document.getElementById("u-country");
            if (cSel && countryVal) { for (let o of cSel.options) { if (o.value === countryVal) { cSel.value = countryVal; break; } } }
            const genres = (m.category || []).map(g => GENRE_IMPORT_MAP[(g.name || "").toLowerCase()]).filter(Boolean);
            setGenreWidget("u-genre-trigger", "u-genre", genres.join(","));
            const lang = subFromLang(m.lang);
            const subSel = document.getElementById("u-sub");
            if (lang) subSel.value = lang;

            const isMovie = m.type === "single";
            document.getElementById("u-type").value = isMovie ? "movie" : "series";
            toggleUploadType();

            if (!isMovie) {
              // Tổng tập lấy từ nguồn; nguồn thiếu -> chỉ tự điền bằng số tập đang có nếu phim đã ĐỦ tập
              // (phim còn đang chiếu mà điền số tập đang có sẽ ra 4/4 sai) -> để trống, form bắt admin nhập.
              const _srcTotalU = parseInt(m.episode_total) || 0;
              const _doneU = /hoàn|full/i.test(m.episode_current || "");
              document.getElementById("u-total-ep").value = _srcTotalU || (_doneU ? serverEpsData.length : "") || "";
              const curNum = _extractEpNum(m.episode_current);
              document.getElementById("u-current-ep").value = curNum || "";
              const curEp = (m.episode_current || "").toLowerCase();
              document.getElementById("u-ep-status").value = (curEp.includes("hoàn") || curEp.includes("full")) ? "Hoàn thành" : "Đang chiếu";
              document.getElementById("u-ep-list").innerHTML = "";
              // Tạo danh sách tập với đúng tên/số tập, KHÔNG điền link SV1
              // (phim này chưa chắc có trên NguonC — SV1 chỉ có link khi Sync
              // sau này tìm thấy phim trên NguonC). Vì phim chỉ có ở KKPhim nên
              // link đó được điền vào SV2 luôn.
              serverEpsData.forEach((ep, i) => {
                uploadAddEpisode(i + 1, "", ep.link_embed || "");
                const embedRows = document.getElementById("u-ep-list").querySelectorAll(".u-ep-row");
                const epLabel = ep.name || ("Tập " + (i + 1));
                if (embedRows[i]) { const ni = embedRows[i].querySelector(".u-ep-name"); if (ni) ni.value = epLabel; }
              });
            } else {
              // Phim lẻ: để trống SV1 embed — lý do tương tự phía trên.
              // Vì phim chỉ có ở KKPhim nên link đó được điền vào SV2 luôn.
              // Không đụng tới M3U8 (đã bỏ tính năng này khỏi form).
              const embedEl = document.getElementById("u-embed-url");
              embedEl.value = "";
              embedEl.dispatchEvent(new Event("input"));
              const first = serverEpsData[0];
              const u2 = document.getElementById("u-embed-url-2");
              if (u2 && first?.link_embed) u2.value = first.link_embed;
            }
            if (res) { res.classList.remove("show"); res.innerHTML = ""; }
            toast("✅ Đã import từ KKPhim! SV1 để trống (phim chưa có ở NguonC), đã điền SV2. Sync sau sẽ tự điền SV1 khi có trên NguonC.");
          }
        } catch (e) {
          console.error(e);
          toast("❌ Lỗi import từ KKPhim: " + e.message);
        }
      }

function _extractEpNum(str) {
        const match = String(str || "").match(/\d+/);
        return match ? parseInt(match[0]) : 0;
      }

function _serverKind(name) {
        const n = _deaccent(String(name || "").toLowerCase());
        if (/thuyet minh|long tieng|\bdub\b|voice over/.test(n)) return "dub";
        if (/vietsub|phu de|\bsub\b/.test(n)) return "vs";
        return "";
      }

/** Chọn server theo loại: vs = Vietsub/phụ đề, dub = Thuyết minh/lồng tiếng.
   - vs: ưu tiên server ghi rõ Vietsub, rồi server không phải thuyết minh; cuối cùng mới lấy bất kỳ.
   - dub: CHỈ lấy server ghi rõ thuyết minh/lồng tiếng; không có thì trả [] (không chèn link Vietsub vào ô thuyết minh). */
function pickServerDataByKind(eps, kind, wantCount) {
        if (!Array.isArray(eps) || !eps.length) return [];
        let pool = eps.filter((sv) => _serverKind(sv.server_name) === kind);
        if (!pool.length && kind === "vs") pool = eps.filter((sv) => _serverKind(sv.server_name) !== "dub");
        if (!pool.length && kind === "vs") pool = eps;
        if (!pool.length) return [];
        let best = pool[0];
        for (const sv of pool) {
          if ((sv.server_data || []).length > (best.server_data || []).length) best = sv;
        }
        let bestData = best?.server_data || [];
        if (wantCount && bestData.length < wantCount) {
          const cand = pool.concat(eps.filter((sv) => pool.indexOf(sv) === -1 && _serverKind(sv.server_name) !== (kind === "vs" ? "dub" : "vs")))
            .find((sv) => (sv.server_data || []).length >= wantCount);
          if (cand) bestData = cand.server_data || [];
        }
        return bestData;
      }

function pickVietsubServerData(eps, wantCount) { return pickServerDataByKind(eps, "vs", wantCount); }
function pickDubServerData(eps, wantCount) { return pickServerDataByKind(eps, "dub", wantCount); }

/** SV2/KKPhim lưu M3U8 thẳng vào link2/link2Dub (web chỉ đọc .m3u8), không lưu link embed player. */
function _kkEpLink(e) {
  const raw = String((e && (e.link_m3u8 || e.link_embed)) || "");
  const inner = raw.match(/[?&]url=([^&]+)/i);
  if (inner) {
    try { const u = decodeURIComponent(inner[1]); if (/\.m3u8(?:[?#]|$)/i.test(u)) return u; } catch (err) {}
  }
  return raw;
}

const COUNTRY_MAP = {
        // 9 mã cũ giữ nguyên để không migrate dữ liệu đã lưu
        "hàn quốc":"kr","han quoc":"kr","korea":"kr","south korea":"kr","south-korea":"kr","han-quoc":"kr",
        "trung quốc":"cn","trung quoc":"cn","china":"cn","trung-quoc":"cn",
        "đài loan":"tw","dai loan":"tw","taiwan":"tw","dai-loan":"tw",
        "hồng kông":"hk","hong kong":"hk","hong-kong":"hk",
        "nhật bản":"jp","nhat ban":"jp","japan":"jp","nhat-ban":"jp",
        "âu mỹ":"us","au my":"us","au-my":"us",
        "mỹ":"us","my":"us","usa":"us","america":"us","united states":"us","united-states":"us",
        "châu âu":"us","chau au":"us","europe":"us","au-my-tay-au":"us","singapore":"us",
        "ấn độ":"in","an do":"in","india":"in",
        "việt nam":"vn","viet nam":"vn","vietnam":"vn","viet-nam":"vn",
        "thái lan":"th","thai lan":"th","thailand":"th","thai-lan":"th",
        // 14 quốc gia mới theo bộ lọc web (mã riêng, không gộp vào Âu Mỹ)
        "anh":"gb","uk":"gb","anh quốc":"gb","united kingdom":"gb","united-kingdom":"gb","england":"gb",
        "pháp":"fr","phap":"fr","france":"fr",
        "canada":"ca",
        "nga":"ru","russia":"ru","russian":"ru",
        "philippines":"ph",
        "úc":"au","uc":"au","australia":"au",
        "đức":"de","duc":"de","germany":"de",
        "tây ban nha":"es","tay ban nha":"es","spain":"es",
        "ý":"it","italy":"it",
        "thổ nhĩ kỳ":"tr","tho nhi ky":"tr","turkey":"tr","turkiye":"tr",
        "indonesia":"id",
        "malaysia":"mal",
        "brazil":"br","brasil":"br",
        "hà lan":"nl","ha lan":"nl","netherlands":"nl","holland":"nl",
      };

const GENRE_IMPORT_MAP = {
        "hành động":"action","tình cảm":"romance","lãng mạn":"langMan","hài hước":"comedy",
        "cổ trang":"costumes","tâm lý":"psychology","hình sự":"crime",
        "chiến tranh":"war","thể thao":"sport","võ thuật":"martial",
        "viễn tưởng":"fantasy","phiêu lưu":"adventure","khoa học viễn tưởng":"scifi","khoa học":"scifi",
        "kinh dị":"horror","âm nhạc":"music",
        "tài liệu":"documentary","gia đình":"family","chính kịch":"drama",
        "bí ẩn":"mystery","học đường":"school",
        "anime":"hoatHinh","hoạt hình":"hoatHinh","tv shows":"",
        // Các thể loại cũ không còn trong bộ lọc web: không gán cho phim mới
        "thần thoại":"","kinh điển":"","18+":"",
      };

function _renderOphimResultItemHTML(m, onClickExpr, sourceTag) {
        const d = m && m._detail && m._detail.movie;
        const year = (d && d.year) || m.year || "";
        const ep = (d && d.episode_current) || m.episode_current || "";
        const country = m._countryLabel || "";
        const typeRaw = String((d && d.type) || m.type || "").toLowerCase();
        const typeLabel = /single|movie|theater/.test(typeRaw) ? "Phim lẻ" : (typeRaw === "series" ? "Phim bộ" : "");
        const metaParts = [m.origin_name || (d && d.origin_name) || "", country, year, typeLabel, ep];
        const src = m._sourceLabel || sourceTag || "NguonC";
        const badgeCls = m._src === "vp" ? "vp" : (m._src === "kk" ? "kk" : "");
        const badge = `<span class="imp-badge ${badgeCls}">${escHtml(src)}</span>`;
        const verified = m._verified ? '<span class="imp-check">✓ khớp</span>' : "";
        return `<div class="ophim-result-item" onclick="${onClickExpr}">
          <img src="${escHtml(m.thumb_url || "")}" alt="" onerror="this.style.display='none'" loading="lazy" decoding="async">
          <div class="ophim-result-info">
            <div class="ophim-result-name">${badge} ${verified} ${escHtml(m.name || m.origin_name || "")}</div>
            <div class="ophim-result-meta">${escHtml(metaParts.filter(Boolean).join(" · "))}</div>
          </div>
        </div>`;
      }

async function _enrichItemsWithCountry(items, detailFn) {
        await Promise.all(items.map(async (m) => {
          try {
            const data = await detailFn(m.slug);
            const dm = data?.movie;
            if (!dm) return;
            // Giữ lại detail đã gọi để các luồng chọn ứng viên không phải fetch lại lần 2.
            m._detail = dm;
            m._countryChecked = true;
            // Detail là nguồn đáng tin nhất: search index thường thiếu/sai năm, quốc gia, loại phim.
            if (dm.country && dm.country.length) m.country = dm.country;
            const codes = [..._countryCodesOf(dm.country)];
            m._countryLabel = codes.length ? codes.map((c) => CL(c)).join(", ")
              : (dm.country?.[0]?.name || "").trim();
            if (dm.year) m.year = dm.year;
            if (dm.type) m.type = dm.type;
            if (dm.origin_name && !m.origin_name) m.origin_name = dm.origin_name;
            if (dm.episode_current) m.episode_current = dm.episode_current;
            if (dm.episode_total) m.episode_total = dm.episode_total;
            if (dm.category && !m.category) m.category = dm.category;
          } catch (e) { /* bỏ qua, không có quốc gia/năm thì thôi */ }
        }));
        return items;
      }

/* ===== BỘ LỌC TÌM KIẾM IMPORT (3 nguồn) =====
   Render options bằng JS để dùng chung danh mục chuẩn với trang Danh mục. */
function _initImporterFilters() {
        const countryOpts = [["", "Mọi quốc gia"], ...COUNTRY_WEB.map(([code, name]) => [code, name])];
        const typeOpts = [["", "Mọi loại"],
          ["single", "Phim lẻ"], ["series", "Phim bộ"],
          ["movie", "Phim lẻ"], ["theater", "Chiếu rạp"]];
        const sourceOpts = [["all", "Tổng hợp 3 nguồn"],
          ["nc", "NguonC (SV1)"], ["kk", "KKPhim (SV2)"], ["vp", "VodPhim (SV3)"]];
        const now = new Date().getFullYear();
        const yearOpts = [["", "Mọi năm"], ...Array.from({ length: 37 }, (_, i) => [String(now - i), String(now - i)])];
        const fill = (id, opts, keep) => {
          const el = document.getElementById(id);
          if (!el || el.dataset.filled) return;
          const cur = keep ? el.value : "";
          el.innerHTML = opts.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
          if (cur) el.value = cur;
          el.dataset.filled = "1";
        };
        ["ophim", "e-ophim"].forEach((p) => {
          fill(`${p}-filter-source`, sourceOpts);
          fill(`${p}-filter-country`, countryOpts);
          fill(`${p}-filter-type`, typeOpts);
          fill(`${p}-filter-year`, yearOpts, false);
        });
      }

function _readOphimFilters(prefix) {
        if (!prefix) return null;
        const val = (id) => { const el = document.getElementById(`${prefix}-filter-${id}`); return el ? String(el.value || "").trim() : ""; };
        const source = val("source") || "all";
        const country = val("country");
        const type = val("type");
        const exactYear = parseInt(val("year"), 10) || 0;
        const verifiedEl = document.getElementById(`${prefix}-filter-verified`);
        const verified = !!(verifiedEl && verifiedEl.checked);
        return (source !== "all" || country || type || exactYear || verified)
          ? { source, country, type, exactYear, verified }
          : null;
      }

/** Lọc theo detail của chính nguồn đó (không gọi nhầm NguonC như bản cũ). */
function _candidatePassesFilters(detail, filters) {
        const f = filters || {};
        const m = detail && detail.movie;
        if (!m) return false;
        if (f.country) {
          const codes = _countryCodesOf(m.country);
          if (codes.size && !codes.has(f.country)) return false;
        }
        if (f.exactYear) {
          const y = parseInt(m.year) || 0;
          if (y && y !== f.exactYear) return false;
        }
        if (f.type) {
          const t = m.type;
          const ok = f.type === "series"
            ? (t === "series" || t === "single" ? t === "series" : false)
            : (f.type === "single" ? t === "single" : t === f.type);
          if (!ok) return false;
        }
        return true;
      }

/* ===== TÌM KIẾM IMPORT CHUẨN (dùng chung cho form cũ và trình soạn thảo) =====
   - Tổng hợp NguonC / KKPhim / VodPhim (hoặc 1 nguồn do admin chọn).
   - Mỗi ứng viên được tra detail của CHÍNH nguồn đó để lấy năm/quốc gia/loại phim thật.
   - Lọc quốc gia / năm / loại / chỉ kết quả đã xác minh tên + năm + phần + quốc gia.
   - Xếp hạng theo điểm khớp; trùng tên giữa các nguồn được gộp, giữ bản khớp nhất. */
const IMP_SOURCES = { nc: "NguonC", kk: "KKPhim", vp: "VodPhim" };

function _impSourceApi(src) {
        if (src === "kk") return KKPhimAPI;
        if (src === "vp") return VodPhimAPI;
        return MovieAPI;
      }

function _impReadFilters(prefix) {
        const val = (id) => { const el = document.getElementById(id); return el ? String(el.value || "").trim() : ""; };
        const ed = prefix === "ed";
        const p = ed ? "ed" : prefix + "-filter";
        const vEl = document.getElementById(ed ? "ed-filter-verified" : p + "-verified");
        return {
          source: val(ed ? "ed-top-src" : p + "-source") || "all",
          country: val(ed ? "ed-filter-country" : p + "-country"),
          year: parseInt(val(ed ? "ed-filter-year" : p + "-year"), 10) || 0,
          type: val(ed ? "ed-filter-type" : p + "-type"),
          verified: !!(vEl && vEl.checked),
        };
      }

function _impTypeOK(raw, want) {
        const t = String(raw || "").toLowerCase();
        if (!want) return true;
        if (want === "series") return t === "series" || t === "tv";
        return t === "single" || t === "movie" || t === "theater"; // phim lẻ
      }

function _impItemMovie(it) { return (it && it._detail && it._detail.movie) || it || {}; }

function _impPassFilters(it, f, names, year, ctx) {
        const m = _impItemMovie(it);
        if (f.country) {
          // Admin đã chọn rõ quốc gia -> không giữ kết quả "không rõ quốc gia".
          const codes = _countryCodesOf(m.country);
          if (!codes.has(f.country)) return false;
        }
        if (f.year && (parseInt(m.year) || 0) !== f.year) return false;
        if (f.type && !_impTypeOK(m.type, f.type)) return false;
        if (f.verified) {
          if (!it._detail) return false;
          if (_filmScore(names, year, _asChecked(m), ctx) < 60) return false;
        }
        return true;
      }

function _impRank(it, f, names, year, ctx) {
        const m = _impItemMovie(it);
        const checked = it._countryChecked ? _asChecked(m) : m;
        let s = _filmScore(names, year, checked, ctx);
        if (s < 0) s = -1;
        if (f.country && _countryCodesOf(m.country).has(f.country)) s += 20;
        const iy = parseInt(m.year) || 0;
        if (f.year && iy === f.year) s += 15;
        else if (year && iy && Math.abs(iy - year) <= 1) s += 8;
        if (it._detail) s += 5;
        return s;
      }

function _impDedupeKey(it) {
        const m = _impItemMovie(it);
        const n = _deaccent(String(m.name || m.origin_name || (it && it.slug) || "")).toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
        return n + "|" + (parseInt(m.year) || 0);
      }

function _impImportExpr(src, slug) {
        const s = String(slug || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
        return `importHotMovie('${s}','${src}')`;
      }

async function _impCollect(opts) {
        const f = _impReadFilters(opts.prefix);
        const names = (opts.names || []).filter(Boolean);
        const year = parseInt(opts.year, 10) || f.year || 0;
        const ctx = Object.assign({}, opts.ctx || {});
        if (!ctx.country && f.country) ctx.country = f.country;
        const compareNames = names.length ? names : [opts.q].filter(Boolean);
        const queries = _searchQueriesFor([opts.q].concat(names), 6);
        const sources = (opts.sources && opts.sources.length) ? opts.sources
          : (f.source !== "all" ? [f.source] : ["nc", "kk", "vp"]);
        let all = [], hits = {}, misses = [];
        for (const src of sources) {
          const api = _impSourceApi(src);
          if (!api) continue;
          let items = [], hit = "";
          for (const query of queries) {
            try {
              const r = src === "nc" ? await api.search(query, 12) : await api.search(query);
              const cur = r?.data?.items || [];
              if (cur.length && !hit) hit = query;
              cur.forEach((it) => {
                if (it && it.slug && !items.some((x) => x.slug === it.slug)) { it._src = src; items.push(it); }
              });
              if (items.some((it) => _isSameFilm(compareNames, year, it, ctx))) break;
            } catch (e) { console.warn("[IMPORT] " + IMP_SOURCES[src] + " search lỗi:", e); }
          }
          if (!items.length) { misses.push(IMP_SOURCES[src]); continue; }
          items = items.slice(0, 18);
          await _enrichItemsWithCountry(items, (slug) => api.detail(slug));
          hits[src] = hit;
          items.forEach((it) => {
            it._src = src;
            it._sourceLabel = IMP_SOURCES[src];
            it._score = _impRank(it, f, compareNames, year, ctx);
            it._verified = !!(it._detail && it._score >= 60);
            it._pass = _impPassFilters(it, f, compareNames, year, ctx);
          });
          all = all.concat(items.filter((it) => it._pass));
        }
        const byKey = new Map();
        all.forEach((it) => {
          const k = _impDedupeKey(it), old = byKey.get(k);
          if (!old || (it._score || -1) > (old._score || -1)) byKey.set(k, it);
        });
        return {
          items: [...byKey.values()].sort((a, b) => (b._score || -1) - (a._score || -1)),
          filters: f, hits, misses, names: compareNames, year, ctx,
        };
      }

async function _doOphimSearch({ inputId, btnId, resultsId, onSelectFnName, kkPrefix, filterPrefix }) {
        const q = document.getElementById(inputId).value.trim();
        if (!q) { toast("❗ Nhập tên phim để tìm"); return; }
        const btn = document.getElementById(btnId);
        const res = document.getElementById(resultsId);
        if (btn) { btn.disabled = true; btn.textContent = "⏳ Đang tìm..."; }
        res.innerHTML = '<div class="ophim-importing">⏳ Đang tra cứu 3 nguồn phim...</div>';
        res.classList.add("show");
        try {
          const prefix = String(resultsId || "").charAt(0) === "e" ? "e" : "u";
          const names = [document.getElementById(prefix + "-title-en")?.value, document.getElementById(prefix + "-title")?.value];
          const year = document.getElementById(prefix + "-year")?.value || "";
          const ctx = _filmCtx(document.getElementById(prefix + "-country")?.value, document.getElementById(prefix + "-title-en")?.value);
          const r = await _impCollect({ prefix: filterPrefix, q, names, year, ctx });
          if (r.items.length) {
            const tag = r.filters.source === "all" ? "3 nguồn" : (IMP_SOURCES[r.filters.source] || "3 nguồn");
            const head = `<div class="ed-sub" style="margin-bottom:6px">${escHtml(tag)} · ${r.items.length} kết quả sau lọc · ✅ = đã xác minh detail. Chọn phim để mở trình soạn thảo.</div>`;
            res.innerHTML = head + r.items.map((m) =>
              _renderOphimResultItemHTML(m, _impImportExpr(m._src, m.slug))).join("");
            return;
          }
          res.innerHTML = '<div class="ophim-importing">😕 Không có phim nào khớp bộ lọc. Thử đổi tên, bỏ lọc quốc gia/năm hoặc tắt “Chỉ kết quả khớp chắc”.</div>';
        } catch(e) {
          console.error("[IMPORT] lỗi:", e);
          res.innerHTML = '<div class="ophim-importing">❌ Lỗi kết nối nguồn phim. Thử lại sau.</div>';
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = "🔍 Tìm"; }
        }
      }

async function searchOPhim() {
        await _doOphimSearch({
          inputId: "ophim-search-input",
          btnId: "ophim-search-btn",
          resultsId: "ophim-results",
          onSelectFnName: "importOPhimFilm",
          kkPrefix: "u",
          filterPrefix: "ophim",
        });
      }

let _currentOPhimSlug = null;

async function importOPhimFromHot(slug) {
        // Bỏ check admin để test - cho phép mọi người dùng fill form xem trước
        toast("⏳ Đang lấy thông tin phim...");

        // Fetch dữ liệu TRƯỚC, rồi mới chuyển trang
        let movieData = null;
        try {
          movieData = await MovieAPI.detail(slug);
        } catch(e) {
          toast("❌ Lỗi kết nối nguồn phim: " + e.message); return;
        }
        const m = movieData?.movie;
        const eps = movieData?.episodes || [];
        if (!m) { toast("❌ Không lấy được dữ liệu phim"); return; }

        // Điền form vào tab "Phim Thường" nhưng KHÔNG tự nhảy tab — admin
        // vẫn ở lại "Phim Hot" và tự bấm qua tab kia khi muốn xem/sửa.
        showUpload();

        // Đợi DOM render
        await new Promise(r => setTimeout(r, 150));

        // ---- Điền form ----
        _currentOPhimSlug = slug;

        const setVal = (id, val) => { const el = document.getElementById(id); if (el && val !== undefined) el.value = val; };

        setVal("u-title", m.name || "");
        setVal("u-title-en", m.origin_name || "");
        setVal("u-year", m.year || "");
        setVal("u-rating", "");
        setVal("u-desc", (m.content || "").replace(/<[^>]*>/g, ""));

        // Poster
        if (m.thumb_url) {
          setVal("u-poster-url", m.thumb_url);
          handlePosterUrl(m.thumb_url);
        }

        // Backdrop
        const bdRaw = m.backdrop_url || m.poster_url;
        if (bdRaw) {
          setVal("u-backdrop-url", bdRaw);
          handleBackdropUrl(bdRaw);
        }

        // Quốc gia
        const countryName = (m.country?.[0]?.name || "").toLowerCase();
        const countryVal = COUNTRY_MAP[countryName] || "";
        if (countryVal) setVal("u-country", countryVal);

        // Thể loại
        const genres = (m.category || []).map(g => GENRE_IMPORT_MAP[(g.name || "").toLowerCase()]).filter(Boolean);
        if (genres.length) setGenreWidget("u-genre-trigger", "u-genre", genres.join(","));

        // Phụ đề
        const lang = subFromLang(m.lang);
        if (lang) setVal("u-sub", lang);

        // Loại phim
        const isMovie = m.type === "single";
        setVal("u-type", isMovie ? "movie" : "series");
        toggleUploadType();

        if (isMovie) {
          // Luôn ghi đè (kể cả để trống) để không lẫn link SV1/SV2 của phim import trước đó
          const sd = pickVietsubServerData(eps)[0];
          setVal("u-m3u8-url", sd?.link_m3u8 || "");
          setVal("u-embed-url", sd?.link_embed || "");
          setVal("u-embed-url-2", "");
          document.getElementById("u-embed-url")?.dispatchEvent(new Event("input"));
        } else {
          const totalEp = parseInt(m.episode_total) || 0;
          if (totalEp) setVal("u-total-ep", totalEp);
          const curNum = _extractEpNum(m.episode_current);
          if (curNum) setVal("u-current-ep", curNum);
          const epStat = document.getElementById("u-ep-status");
          if (epStat) epStat.value = (m.episode_current || "").toLowerCase().includes("hoàn") ? "Hoàn thành" : "Đang chiếu";

          // Luôn xóa danh sách tập cũ trước khi điền, tránh lẫn tập của phim vừa import trước
          const serverEps = pickVietsubServerData(eps, curNum);
          const _epListEl = document.getElementById("u-ep-list");
          if (_epListEl) _epListEl.innerHTML = "";
          serverEps.forEach((ep, i) => {
            uploadAddEpisode(i + 1, ep.link_embed || "", "");
            const rows = _epListEl ? _epListEl.querySelectorAll(".u-ep-row") : [];
            if (rows[i]) { const ni = rows[i].querySelector(".u-ep-name"); if (ni) ni.value = ep.name || ("Tập " + (i + 1)); }
          });
        }

        document.getElementById("page-upload")?.scrollIntoView({ behavior: "smooth" });
        toast("✅ Đã điền thông tin! Kiểm tra và bấm Thêm Phim.");
        // Tự động tìm & điền SV2 từ KKPhim (không chặn luồng chính, chạy nền)
        if (isMovie) fetchSV2SingleFromKKPhim('u');
        else fetchSV2SeriesFromKKPhim('u');
        // Tự động tìm & điền SV3 từ VodPhim (chạy nền, giống SV2)
        if (isMovie) fetchSV3SingleFromVodPhim('u');
        else fetchSV3SeriesFromVodPhim('u');
      }

async function importOPhimFilm(slug) {
        console.log("[Import] importOPhimFilm được gọi với slug:", slug); // DEBUG
        _currentOPhimSlug = slug;
        const res = document.getElementById("ophim-results");
        if (res) res.innerHTML = '<div class="ophim-importing">⏳ Đang lấy thông tin phim...</div>';
        try {
          const data = await MovieAPI.detail(slug);
          console.log("[Import] MovieAPI.detail trả về:", data); // DEBUG
          const m = data?.movie;
          const eps = data?.episodes || [];
          if (!m) { toast("❌ Không lấy được dữ liệu phim"); return; }

          // === Fill basic info (dùng chung cho mọi loại phim) ===
          document.getElementById("u-title").value = m.name || "";
          document.getElementById("u-title-en").value = m.origin_name || "";
          document.getElementById("u-year").value = m.year || "";
          document.getElementById("u-rating").value = "";
          document.getElementById("u-desc").value = (m.content || "").replace(/<[^>]*>/g,"");

          // Poster
          if (m.thumb_url) {
            document.getElementById("u-poster-url").value = m.thumb_url;
            handlePosterUrl(m.thumb_url);
          }
          // Backdrop
          if (m.backdrop_url || m.poster_url) {
            const bdFull = m.backdrop_url || m.poster_url;
            document.getElementById("u-backdrop-url").value = bdFull;
            handleBackdropUrl(bdFull);
          }

          // Lưu slug để submit
          const slugHiddenEl = document.getElementById("c-ophim-slug-hidden");
          if (slugHiddenEl) slugHiddenEl.value = slug;

          // === Xác định loại phim từ OPhim ===
          const ophimType = m.type; // "single" | "series"

          {
            // === Chế độ tự động từ OPhim (movie / series) ===
            // Country
            const countrySlug = (m.country?.[0]?.slug || m.country?.[0]?.name || "").toLowerCase();
            const countryName = (m.country?.[0]?.name || "").toLowerCase();
            let countryVal = COUNTRY_MAP[countryName] || COUNTRY_MAP[countrySlug] || "";
            const cSel = document.getElementById("u-country");
            if (cSel) { for (let o of cSel.options) { if (o.value === countryVal) { cSel.value = countryVal; break; } } }

            // Genre (multi)
            const genres = (m.category || []).map(g => {
              const n = (g.name || "").toLowerCase();
              return GENRE_IMPORT_MAP[n] || null;
            }).filter(Boolean);
            setGenreWidget("u-genre-trigger","u-genre", genres.join(","));

            // Sub
            const lang = subFromLang(m.lang);
            const subSel = document.getElementById("u-sub");
            if (lang) subSel.value = lang;

            // Type & episodes
            const isMovie = ophimType === "single";
            const typeSel = document.getElementById("u-type");
            typeSel.value = isMovie ? "movie" : "series";
            toggleUploadType();

            if (!isMovie) {
              // Series: fill episodes
              const totalEp = m.episode_total ? parseInt(m.episode_total) : 0;
              document.getElementById("u-total-ep").value = totalEp || "";
              const curEp = m.episode_current || "";
              const curNum = _extractEpNum(curEp);
              document.getElementById("u-current-ep").value = curNum || "";
              const epStat = document.getElementById("u-ep-status");
              if (curEp.toLowerCase().includes("hoàn") || curEp.toLowerCase().includes("full")) epStat.value = "Hoàn thành";
              else epStat.value = "Đang chiếu";

              // Luôn xóa danh sách tập cũ trước khi điền, tránh lẫn tập của phim tìm trước đó
              const serverEpsData = pickVietsubServerData(eps, curNum);
              document.getElementById("u-ep-list").innerHTML = "";
              serverEpsData.forEach((ep, i) => {
                uploadAddEpisode(i + 1, ep.link_embed || "", "");
                const embedRows = document.getElementById("u-ep-list").querySelectorAll(".u-ep-row");
                const epLabel = ep.name || ("Tập " + (i + 1));
                if (embedRows[i]) { const ni = embedRows[i].querySelector(".u-ep-name"); if (ni) ni.value = epLabel; }
              });
            } else {
              // Movie: fill embed/m3u8 — luôn ghi đè (kể cả để trống) để không lẫn link phim khác
              const serverData = pickVietsubServerData(eps)[0];
              document.getElementById("u-m3u8-url").value = serverData?.link_m3u8 || "";
              const embedEl = document.getElementById("u-embed-url");
              embedEl.value = serverData?.link_embed || "";
              embedEl.dispatchEvent(new Event("input"));
            }
            toast("✅ Đã import thông tin phim! Kiểm tra lại và nhấn Thêm Phim.");
            // Tự động tìm & điền SV2 từ KKPhim (không chặn luồng chính, chạy nền)
            if (isMovie) fetchSV2SingleFromKKPhim('u');
            else fetchSV2SeriesFromKKPhim('u');
            // Tự động tìm & điền SV3 từ VodPhim (chạy nền, giống SV2)
            if (isMovie) fetchSV3SingleFromVodPhim('u');
            else fetchSV3SeriesFromVodPhim('u');
          }

          if (res) { res.classList.remove("show"); res.innerHTML = ""; }
          const searchInput = document.getElementById("ophim-search-input");
          if (searchInput) searchInput.value = "";
        } catch(e) {
          console.error(e);
          toast("❌ Lỗi import: " + e.message);
          if (res) res.innerHTML = '<div class="ophim-importing">❌ Lỗi. Thử lại.</div>';
        }
      }

async function searchOPhimEdit() {
        await _doOphimSearch({
          inputId: "e-ophim-search-input",
          btnId: "e-ophim-search-btn",
          resultsId: "e-ophim-results",
          onSelectFnName: "importOPhimFilmEdit",
          kkPrefix: "e",
          filterPrefix: "e-ophim",
        });
      }

let _currentOPhimSlugEdit = null;

async function importOPhimFilmEdit(slug) {
        _currentOPhimSlugEdit = slug;
        const res = document.getElementById("e-ophim-results");
        res.innerHTML = '<div class="ophim-importing">⏳ Đang lấy thông tin phim...</div>';
        try {
          const data = await MovieAPI.detail(slug);
          const m = data?.movie;
          const eps = data?.episodes || [];
          if (!m) { toast("❌ Không lấy được dữ liệu phim"); return; }

          // Fill basic info
          document.getElementById("e-title").value = m.name || "";
          document.getElementById("e-title-en").value = m.origin_name || "";
          document.getElementById("e-year").value = m.year || "";
          document.getElementById("e-desc").value = (m.content || "").replace(/<[^>]*>/g,"");

          // Poster URL
          if (m.thumb_url) {
            document.getElementById("e-poster").value = m.thumb_url;
            editHandleImageUrl(m.thumb_url, "poster");
          }
          // Backdrop URL
          if (m.backdrop_url || m.poster_url) {
            const bdFull = m.backdrop_url || m.poster_url;
            document.getElementById("e-backdrop").value = bdFull;
            editHandleImageUrl(bdFull, "backdrop");
          }

          // Country
          const countryName = (m.country?.[0]?.name || "").toLowerCase();
          const countryVal = COUNTRY_MAP[countryName] || "";
          if (countryVal) document.getElementById("e-country").value = countryVal;

          // Genre
          const genres = (m.category || []).map(g => GENRE_IMPORT_MAP[(g.name||"").toLowerCase()]).filter(Boolean);
          if (genres.length) setGenreWidget("e-genre-trigger","e-genre", genres.join(","));

          // Sub
          const lang = subFromLang(m.lang);
          const subSel = document.getElementById("e-sub");
          if (lang) subSel.value = lang;

          // Type
          const isMovie = m.type === "single";
          document.getElementById("e-type").value = isMovie ? "movie" : "series";

          if (!isMovie) {
            // Giữ tổng số tập đã lưu nếu NguonC trả số nhỏ hơn (đang chiếu 2/2 là số sai)
            const _prevTotalE = parseInt(document.getElementById("e-total-ep").value) || 0;
            const totalEp = _resolveTotalEp({
              nguonc: parseInt(m.episode_total) || 0, prev: _prevTotalE,
              cur: _extractEpNum(m.episode_current),
              completed: /hoàn|full/i.test(m.episode_current || ""),
            });
            document.getElementById("e-total-ep").value = totalEp || "";
            const curNum = _extractEpNum(m.episode_current);
            document.getElementById("e-current-ep").value = curNum || "";
            const epStat = document.getElementById("e-ep-status");
            const curEp = (m.episode_current || "").toLowerCase();
            epStat.value = (curEp.includes("hoàn") || curEp.includes("full")) ? "Hoàn thành" : "Đang chiếu";

            // Gộp với dữ liệu tập đã có sẵn trước khi ghi đè: giữ nguyên Server 2
            // (link2) admin đã tự điền/sửa tay trước đó — trước đây bị xóa trắng
            // mỗi lần "Cập nhật từ OPhim" vì code luôn tạo lại toàn bộ danh sách
            // tập với Server 2 để trống. Chỉ Server 1 + M3U8 được cập nhật theo
            // nguồn mới; tập nào nguồn mới không có link thì vẫn giữ link cũ.
            const _wantEp = _extractEpNum(m.episode_current);
            const serverEps = pickVietsubServerData(eps, _wantEp);
            const oldEmbedEps = getEditEpisodes();
            const oldM3u8Eps = getEditM3U8Episodes();
            const newEmbedEps = serverEps.map((ep, i) => ({ name: ep.name || `Tập ${i + 1}`, link: ep.link_embed || "" }));
            const newM3u8Eps = serverEps.map((ep, i) => ({ name: ep.name || `Tập ${i + 1}`, link: ep.link_m3u8 || "" }));
            const mergedEmbed = mergeEpisodes(oldEmbedEps, newEmbedEps);
            const mergedM3u8 = mergeEpisodes(oldM3u8Eps, newM3u8Eps);

            const m3u8List = document.getElementById("e-episode-m3u8-list");
            const embedList = document.getElementById("e-episode-list");
            m3u8List.innerHTML = ""; embedList.innerHTML = "";
            mergedEmbed.forEach((ep, i) => editAddEpisode(ep.name, ep.link, i + 1, ep.link2 || "", ep.link3 || ""));
            mergedM3u8.forEach((ep, i) => editAddM3U8Episode(ep.name, ep.link, i + 1));

            // Cập nhật luôn ô hiển thị "Tập x/y" (trước đây vẫn giữ chữ cũ nên tưởng chưa thêm được tập mới)
            const _epDisp = document.getElementById("e-ep");
            if (_epDisp && totalEp) {
              const _linked = mergedEmbed.filter(e => e.link).length;
              const _cur = curNum || _linked;
              _epDisp.value = epStat.value === "Hoàn thành" ? `Full ${totalEp} tập` : `Tập ${_cur}/${totalEp}`;
            }
            window._lastImportEpInfo = { have: serverEps.length, want: _wantEp };
          } else {
            const serverData = pickVietsubServerData(eps)[0];
            document.getElementById("e-m3u8-url").value = serverData?.link_m3u8 || "";
            document.getElementById("e-embed-url").value = serverData?.link_embed || "";
          }

          res.classList.remove("show");
          res.innerHTML = "";
          document.getElementById("e-ophim-search-input").value = "";
          {
            const _i = window._lastImportEpInfo; window._lastImportEpInfo = null;
            if (!isMovie && _i && _i.want && _i.have < _i.want) {
              toast(`⚠️ Nguồn báo đã có tập ${_i.want} nhưng mới có ${_i.have} tập có link — nguồn có thể chưa đăng link tập mới, thử lại sau.`);
            } else {
              toast("✅ Đã cập nhật thông tin từ OPhim! Kiểm tra rồi nhấn Lưu.");
            }
          }
          // Tự động tìm & điền SV2 từ KKPhim (không chặn luồng chính, chạy nền)
          if (isMovie) fetchSV2SingleFromKKPhim('e');
          else fetchSV2SeriesFromKKPhim('e');
          // Tự động tìm & điền SV3 từ VodPhim (chạy nền, giống SV2)
          if (isMovie) fetchSV3SingleFromVodPhim('e');
          else fetchSV3SeriesFromVodPhim('e');
        } catch(e) {
          console.error(e);
          toast("❌ Lỗi import: " + e.message);
          res.innerHTML = '<div class="ophim-importing">❌ Lỗi. Thử lại.</div>';
        }
      }

let _notifEpItems = [];

function switchNotifTab(tab) {
        const isEp = tab === 'ep';
        document.getElementById("notif-panel-ep").style.display = isEp ? "block" : "none";
        document.getElementById("notif-panel-cmt").style.display = isEp ? "none" : "block";
        const epBtn = document.getElementById("notif-tab-ep");
        const cmtBtn = document.getElementById("notif-tab-cmt");
        if (epBtn) epBtn.classList.toggle("on", isEp);
        if (cmtBtn) cmtBtn.classList.toggle("on", !isEp);
      }

async function pushEpNotifs(updatedMovies) {
        if (!updatedMovies || !updatedMovies.length) return;
        const now = new Date().toISOString();
        const items = updatedMovies.map(m => ({
          title: m.title,
          ep: m.ep || "",
          poster: m.poster || "",
          created_at: now
        }));
        console.log("[NOTIF] Pushing", items.length, "items:", items.map(i => i.title + " " + i.ep));
        try {
          const res = await fetch(`${SB_URL}/rest/v1/${SB_EPNOTIFS_TABLE}`, {
            method: "POST",
            headers: { "apikey": SB_KEY, "Authorization": "Bearer " + (_authToken || SB_KEY), "Content-Type": "application/json", "Prefer": "return=minimal" },
            body: JSON.stringify(items)
          });
          if (!res.ok) {
            const err = await res.text();
            console.warn("[NOTIF] Lỗi lưu:", err);
          } else {
            console.log("[NOTIF] Lưu thành công");
          }
        } catch(e) { console.warn("Lỗi lưu ep_notifs:", e); }
        _notifEpItems = [...items, ..._notifEpItems];
        renderEpNotifs();
      }

function renderEpNotifs() {
        const list = document.getElementById("notif-ep-list");
        const empty = document.getElementById("notif-ep-empty");
        const loading = document.getElementById("notif-ep-loading");
        const count = document.getElementById("notif-ep-count");
        if (!list) return;
        if (loading) loading.style.display = "none";
        if (!_notifEpItems.length) {
          if (empty) empty.style.display = "block";
          list.innerHTML = "";
          if (count) count.textContent = "0";
          return;
        }
        if (empty) empty.style.display = "none";
        if (count) count.textContent = _notifEpItems.length;
        list.innerHTML = _notifEpItems.map(item => `<div class="ntf-item">
            ${item.poster ? `<img class="ntf-poster" src="${item.poster}" alt="" loading="lazy" decoding="async" onerror="this.style.display='none'">` : `<div class="ntf-poster-ph">🎬</div>`}
            <div class="ntf-body">
              <div class="ntf-name">${escHtml(item.title)}</div>
              <div class="ntf-ep">${escHtml(item.ep || "")}</div>
            </div>
            <div class="ntf-time">🕒 ${timeAgo(item.time)}</div>
          </div>`).join("");
      }

const SB_ADMIN_COMMENTS_RPC = "admin_user_comments";

/** Khóa chống trùng giữa bảng comments (seed/admin) và user_data (bình luận người dùng). */
function _adminCmtKey(c) {
        return [normalizeStr(c.author_name || ""), normalizeStr(c.content || ""), String(c.created_at || "").slice(0, 16)].join("|");
      }

const _adminCmtSlug = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Web lưu bình luận mới ở localStorage rồi đồng bộ vào user_data[key=nhotphim:comments]
    (RLS theo từng user). Admin gọi hàm RPC security-definer trên Supabase bằng anon key,
    không đưa secret/service key vào browser. */
async function _adminLoadUserComments() {
        try {
          const res = await fetch(`${SB_URL}/rest/v1/rpc/${SB_ADMIN_COMMENTS_RPC}`, {
            method: "POST",
            headers: {
              "apikey": SB_KEY,
              "Authorization": "Bearer " + (_authToken || SB_KEY),
              "Content-Type": "application/json"
            },
            body: "{}"
          });
          if (!res.ok) {
            const text = await res.text().catch(() => "");
            const missing = /not found|does not exist|schema cache|function/i.test(text);
            return { items: [], note: missing || res.status === 404 ? "no-rpc" : "error-" + res.status };
          }
          const rows = await res.json();
          if (!Array.isArray(rows)) return { items: [], note: "" };
          const titleBySlug = {};
          (MOVIES || []).forEach((m) => {
            [m.ophim_slug, m.title, m.titleen].forEach((v) => {
              const k = _adminCmtSlug(v);
              if (k) titleBySlug[k] = m.title;
            });
          });
          // Tombstone được gộp từ mọi thiết bị/tài khoản, như cách web merge comment.
          const deleted = new Set();
          rows.forEach((r) => {
            const ids = r && r.deleted_ids;
            if (Array.isArray(ids)) ids.forEach((id) => deleted.add(String(id)));
          });
          const seen = new Set(), items = [];
          rows.forEach((r) => {
            const c = r && r.comment;
            if (!c || typeof c !== "object" || !c.content || deleted.has(String(c.id || ""))) return;
            const slug = String(r.slug || "");
            const dedupe = slug + "::" + String(c.id || c.content || "");
            if (seen.has(dedupe)) return;
            seen.add(dedupe);
            items.push({
              id: String(c.id || ""),
              author_name: String(c.name || "Ẩn danh"),
              content: String(c.content || ""),
              movie_title: titleBySlug[_adminCmtSlug(slug)] || slug || "?",
              created_at: String(c.createdAt || c.time || ""),
              is_admin: !!c.admin || ["admin", "mod"].indexOf(String(c.role || "").toLowerCase()) >= 0,
              avatar: String(c.avatar || "")
            });
          });
          return { items, note: "" };
        } catch (e) {
          return { items: [], note: "error" };
        }
      }

async function loadAdminNotifs() {
        // Load ep_notifs từ Supabase
        try {
          const res = await fetch(
            `${SB_URL}/rest/v1/${SB_EPNOTIFS_TABLE}?order=created_at.desc&limit=30`,
            { headers: { "apikey": SB_KEY, "Authorization": "Bearer " + (_authToken || SB_KEY) } }
          );
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data) && data.length) {
              _notifEpItems = data.map(d => ({
                title: d.title || "",
                ep: d.ep || "",
                poster: d.poster || "",
                time: d.created_at || new Date().toISOString()
              }));
            }
          } else if (res.status === 404 || res.status === 400) {
            // Table chưa tồn tại - hiện hướng dẫn
            const epEmpty = document.getElementById("notif-ep-empty");
            if (epEmpty) epEmpty.innerHTML = '⚠️ Chưa có bảng <b>ep_notifs</b>.<br><span style="font-size:10px;color:var(--muted2);">Vào Supabase → SQL Editor → chạy:<br><code style="font-size:10px;color:#60a5fa;">create table ep_notifs (id bigint generated always as identity primary key, title text, ep text, poster text, created_at timestamptz default now());</code></span>';
          }
        } catch(e) { console.warn("Lỗi load ep_notifs:", e); }
        renderEpNotifs();
        const loading = document.getElementById("notif-cmt-loading");
        const empty = document.getElementById("notif-cmt-empty");
        const hint = document.getElementById("notif-cmt-hint");
        const list = document.getElementById("notif-cmt-list");
        const count = document.getElementById("notif-cmt-count");
        if (!list) return;
        if (loading) loading.style.display = "block";
        if (empty) empty.style.display = "none";
        list.innerHTML = "";
        const [baseResult, userResult] = await Promise.all([
          (async () => {
            try {
              const res = await fetch(
                `${SB_URL}/rest/v1/${SB_COMMENTS_TABLE}?order=created_at.desc&limit=30&select=id,author_name,content,movie_title,created_at,is_admin`,
                { headers: { "apikey": SB_KEY, "Authorization": "Bearer " + (_authToken || SB_KEY) } }
              );
              const data = await res.json();
              return { items: Array.isArray(data) ? data : [], ok: res.ok };
            } catch (e) { return { items: [], ok: false }; }
          })(),
          _adminLoadUserComments()
        ]);
        if (loading) loading.style.display = "none";
        // user_data là nguồn bình luận mới; bảng comments giữ bản seed/admin. Gộp và bỏ trùng.
        const seen = new Set(), all = [];
        baseResult.items.concat(userResult.items).forEach((c) => {
          const key = _adminCmtKey(c);
          if (!key || seen.has(key)) return;
          seen.add(key);
          all.push(c);
        });
        all.sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0));
        const data = all.slice(0, 30);
        if (hint) {
          const messages = {
            "no-rpc": "⚠️ Chưa có hàm admin_user_comments trên Supabase — chạy SQL thiết lập để hiện bình luận mới.",
            "error-401": "❌ Anon key không có quyền gọi hàm admin_user_comments (401).",
            "error": "❌ Không đọc được bình luận người dùng từ user_data."
          };
          const note = messages[userResult.note] || "";
          hint.textContent = note;
          hint.style.display = note ? "block" : "none";
        }
        if (!baseResult.ok && !userResult.items.length) {
          if (empty) { empty.textContent = "❌ Lỗi tải bình luận."; empty.style.display = "block"; }
          if (count) count.textContent = "0";
        } else if (!data.length) {
          if (empty) empty.style.display = "block";
          if (count) count.textContent = "0";
        } else {
          if (count) count.textContent = data.length;
          list.innerHTML = data.map(c => `<div class="ntf-item ntf-cmt">
                <div class="ntf-avatar ${c.is_admin ? "adm" : ""}">${c.is_admin ? 'A' : (c.author_name?.[0]||'?').toUpperCase()}</div>
                <div class="ntf-body">
                  <div class="ntf-line">
                    <span class="ntf-name">${escHtml(c.author_name || 'Ẩn danh')}</span>
                    ${c.is_admin ? '<span class="ntf-adm">ADMIN</span>' : ''}
                    <span class="ntf-time">· ${timeAgo(c.created_at)}</span>
                  </div>
                  <div class="ntf-movie">📽 ${escHtml(c.movie_title || '?')}</div>
                  <div class="ntf-text">${escHtml(c.content || '')}</div>
                </div>
              </div>`).join("");
        }
        renderEpNotifs();
      }

function showSyncBadge(count) {
        const label = count > 9 ? "9+" : String(count);
        ["sync-badge", "sync-badge-mobile", "sync-badge-menu"].forEach(id => {
          const el = document.getElementById(id);
          if (!el) return;
          el.textContent = label;
          el.style.display = "inline-flex";
        });
        const dot = document.getElementById("sync-badge-avatar");
        if (dot && isAdmin()) dot.style.display = "block";
      }

function _resolveTotalEp(o) {
        const n = o.nguonc || 0, k = o.kk || 0, p = o.prev || 0, c = o.cur || 0;
        if (o.completed) return n || k || p || c;
        return Math.max(n, k, p);
      }

/** Khóa tập: số tập là chính; nếu phim có part_number thì thêm tiền tố để
   không gộp nhầm "Tập 1" của phần 1 và phần 2 thành một hàng. */
function _epKey(name, part) {
        const n = _extractEpNum(name);
        const base = n > 0 ? "n" + n : "s" + normalizeStr(String(name || "")).replace(/[^a-z0-9]+/g, "");
        const p = parseInt(part) || 0;
        return p > 0 ? "p" + p + ":" + base : base;
      }

function _alignLink2(eps, kkData, part) {
        const byKey = {};
        (kkData || []).forEach((k, i) => {
          const key = _epKey(k.name || ("Tập " + (i + 1)), part);
          if (!byKey[key] && _kkEpLink(k)) byKey[key] = _kkEpLink(k);
        });
        return eps.map((e, i) => {
          const key = _epKey(e.name, part);
          if (byKey[key]) return byKey[key];
          // tên không có số tập (vd "Full") -> mới khớp theo vị trí
          return key.charAt(0) === "s" ? _kkEpLink(kkData?.[i]) : "";
        });
      }

function mergeEpisodes(oldEps, newEps, newLink2List, newLink3List, part, newLink1DubList, newLink2DubList, newLink3DubList) {
        const oldByName = {}, oldByKey = {};
        (oldEps || []).forEach(e => {
          if (!e || !e.name) return;
          oldByName[e.name] = e;
          const k = _epKey(e.name, part);
          if (!oldByKey[k]) oldByKey[k] = e;
        });
        const used = new Set();
        const merged = newEps.map((e, i) => {
          const key = _epKey(e.name, part);
          const old = oldByName[e.name] || oldByKey[key] || {};
          used.add(key);
          const at = (list) => (list && list[i]) ? list[i] : "";
          const autoLink2 = at(newLink2List), autoLink3 = at(newLink3List);
          const autoLink1Dub = at(newLink1DubList), autoLink2Dub = at(newLink2DubList), autoLink3Dub = at(newLink3DubList);
          const pick = (k) => (e[k] || old[k]) ? (e[k] || old[k]) : null;
          const out = {
            name: e.name,
            link: e.link || old.link || "",
            link2: old.link2 || autoLink2 || "",
            link3: old.link3 || autoLink3 || "",
            linkDub: old.linkDub || autoLink1Dub || "",
            link2Dub: old.link2Dub || autoLink2Dub || "",
            link3Dub: old.link3Dub || autoLink3Dub || "",
          };
          ["linkDub", "link2Dub", "link3Dub", "m3u8", "m3u8_2", "m3u8_3", "m3u8Dub", "m3u8_2Dub", "m3u8_3Dub", "thumb", "quality"]
            .forEach((k) => { const v = pick(k); if (v) out[k] = v; });
          return out;
        });
        // Nguồn trả thiếu tập (cache cũ/chưa cập nhật) -> KHÔNG làm mất tập cũ đã có link
        (oldEps || []).forEach(e => {
          const key = e && e.name ? _epKey(e.name, part) : "";
          if (!key || used.has(key)) return;
          if (e.link || e.link2 || e.link3 || e.linkDub || e.link2Dub || e.link3Dub) { merged.push(Object.assign({}, e)); used.add(key); }
        });
        // Sắp xếp theo số tập nếu tất cả đều có số
        if (merged.every(x => _extractEpNum(x.name) > 0)) merged.sort((a, b) => _extractEpNum(a.name) - _extractEpNum(b.name));
        return merged;
      }

function _maxLinkedEp(eps) {
        let mx = 0;
        (eps || []).forEach(e => { if (e && (e.link || e.link2 || e.link3 || e.linkDub || e.link2Dub || e.link3Dub)) mx = Math.max(mx, _extractEpNum(e.name)); });
        return mx;
      }

function _splitSeason(str) {
        let t = normalizeStr(String(str || ""));
        let season = 0;
        // Bỏ các nhãn phụ không thuộc tên phim: [Vietsub], (Lồng tiếng), (HD), (2023), (12/12)...
        t = t.replace(/[\(\[]\s*(?:vietsub|thuyet minh|long tieng|phu de|full hd|hd|cam|4k|full|hoan tat|hoan thanh|\d+\s*\/\s*\d+|(?:19|20)\d{2})[^\)\]]*[\)\]]/g, " ");
        const WORD = { mot:1, hai:2, ba:3, bon:4, sau:6, bay:7, tam:8, chin:9, muoi:10,
          one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10,
          i:1, ii:2, iii:3, iv:4, v:5, vi:6, vii:7, viii:8, ix:9, x:10 };
        const toNum = (w) => /^\d+$/.test(w) ? (parseInt(w) || 0) : (WORD[w] || 0);
        // "Phần 2", "Phần hai", "Season II", "Part 3", "Mùa 1", "Series 2", "SS2", "S2"
        t = t.replace(/[\(\[\-:]?\s*\b(?:phan|mua|season|part|series|ss)\s*0?(\d{1,2}|mot|hai|ba|bon|sau|bay|tam|chin|muoi|one|two|three|four|five|six|seven|eight|nine|ten|viii|vii|vi|iv|ix|iii|ii|i|v|x)\b\s*[\)\]]?/g,
          function (_m, n) { season = toNum(n) || season; return " "; });
        // "2nd season", "3rd part"
        t = t.replace(/\b(\d{1,2})(?:st|nd|rd|th)\s*(?:season|part)\b/g, function (_m, n) { season = parseInt(n) || season; return " "; });
        // "S1", "S02" (chỉ khi dính liền với số)
        t = t.replace(/(?:^|\s)s0?(\d{1,2})(?=\s|$)/g, function (_m, n) { season = parseInt(n) || season; return " "; });
        // "Bác Sĩ Romantic 2" — số đứng cuối tên (2..9) coi là số phần
        if (!season) {
          const mm = t.match(/^(.*\S)\s+([2-9])\s*$/);
          if (mm && mm[1].replace(/[^a-z0-9]+/g, "").length >= 3) { season = parseInt(mm[2]); t = mm[1]; }
        }
        return { key: t.replace(/[^a-z0-9]+/g, ""), season: season };
      }

function _filmNameInfos(list) {
        const out = [];
        (list || []).forEach((n) => {
          const i = _splitSeason(n);
          if (i.key.length >= 3) out.push(i);
        });
        return out;
      }

function _yearsCompatible(a, b) {
        const x = parseInt(a), y = parseInt(b);
        if (!(x >= 1900) || !(y >= 1900)) return true; // thiếu năm -> không dùng năm để loại
        return Math.abs(x - y) <= 1;
      }

function _countryCodesOf(list) {
        const out = new Set();
        (Array.isArray(list) ? list : (list ? [list] : [])).forEach((c) => {
          const raw = typeof c === "string" ? c : (c && (c.slug || c.name)) || "";
          const k = String(raw).toLowerCase().trim();
          if (!k) return;
          const nk = normalizeStr(k);
          const hit = COUNTRY_MAP[k] || COUNTRY_MAP[nk] || COUNTRY_MAP[nk.replace(/\s+/g, "-")] || COUNTRY_MAP[nk.replace(/-/g, " ")];
          if (hit) out.add(hit);
          // Nguồn/search trả thẳng mã quốc gia (kr, gb, mal...) thì giữ nguyên mã đó.
          else if (/^[a-z]{2,3}$/.test(nk)) out.add(nk);
        });
        return out;
      }

function _countryCompatible(myCountry, itemCountry) {
        const mine = String(myCountry || "").toLowerCase().trim();
        if (!mine) return true;
        const theirs = _countryCodesOf(itemCountry);
        if (!theirs.size) return true; // nguồn không trả quốc gia -> không rõ
        return theirs.has(mine);
      }

function _asChecked(movie) { return Object.assign({}, movie, { _countryChecked: true }); }

function _filmCtx(country, origin) { return { country: country || "", origin: origin || "" }; }

/* ===== ĐỊNH DANH PHIM CHUẨN =====
   Slug riêng từng nguồn được lưu trong extra.sourceSlug để lần sau gọi thẳng detail,
   không phụ thuộc vào kết quả search (search index hay bị thiếu/trễ). */
function _sourceSlugFor(m, src) {
        try { const s = m && m.extra && m.extra.sourceSlug; if (s && s[src]) return s[src]; } catch (e) {}
        if (src === "nc") return (m && (m.ophimSlug || m.ophim_slug)) || "";
        if (src === "kk") return (m && m._kkSlug) || "";
        if (src === "vp") return (m && m._vpSlug) || "";
        return "";
      }

function _sourceSlugSet(m, src, slug, persist) {
        if (!m || !slug) return;
        try {
          m.extra = m.extra || {};
          m.extra.sourceSlug = Object.assign({}, m.extra.sourceSlug, { [src]: slug });
        } catch (e) {}
        if (src === "nc") m.ophimSlug = slug;
        else if (src === "kk") m._kkSlug = slug;
        else if (src === "vp") m._vpSlug = slug;
        if (persist && m.id) {
          fetch(`${SB_URL}/rest/v1/${SB_TABLE}?id=eq.${m.id}`, {
            method: "PATCH", headers: SB_HEADERS, body: JSON.stringify({ extra: m.extra }),
          }).catch((e) => console.warn("[SLUG] Lưu slug nguồn lỗi:", e));
        }
      }

function _deaccent(s) { return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }

/** Tên gốc có thể gộp nhiều alias cách nhau bằng dấu phẩy ("Doraemon, Đôrêmon, ..."). */
function _aliasList(s) {
        return String(s || "").split(/[,;|]/).map((x) => x.trim()).filter((x) => x.length >= 3);
      }

function _itemTitleInfos(item) {
        const out = [];
        [item && item.origin_name, item && item.original_name, item && item.name_en,
         item && item.name, item && item.title, item && item.titleen].forEach((v) => {
          _aliasList(v).forEach((a) => {
            const i = _splitSeason(a);
            if (i.key.length >= 3 && !out.some((x) => x.key === i.key && x.season === i.season)) out.push(i);
          });
        });
        return out;
      }

/** Điểm khớp: tên gốc/tên Việt (cả alias) + season/phần + năm + quốc gia.
   - Tên khớp chính xác: 100. Substring chỉ được tin khi đã xác minh detail + năm đúng + cùng nước.
   - Lệch năm > 1 hoặc khác season/quốc gia -> loại ngay. */
function _filmScore(names, year, item, ctx) {
        if (!item) return -1;
        const mine = [];
        (names || []).forEach((v) => _aliasList(v).forEach((a) => {
          const i = _splitSeason(a);
          if (i.key.length >= 3 && !mine.some((x) => x.key === i.key && x.season === i.season)) mine.push(i);
        }));
        const theirs = _itemTitleInfos(item);
        if (!mine.length || !theirs.length) return -1;

        let nameScore = -1, seasonOk = false;
        for (const a of mine) for (const b of theirs) {
          if ((a.season || 1) !== (b.season || 1)) continue; // khác phần -> không phải cùng phim
          seasonOk = true;
          let s = -1;
          if (a.key === b.key) s = 100;
          else {
            const short = a.key.length <= b.key.length ? a.key : b.key;
            const long = short === a.key ? b.key : a.key;
            if (short.length >= 8 && long.indexOf(short) !== -1) {
              const ratio = short.length / long.length;
              s = ratio >= 0.8 ? 78 : ratio >= 0.6 ? 55 : -1;
            }
          }
          if (s > nameScore) nameScore = s;
        }
        if (nameScore < 0 || !seasonOk) return -1;

        const ctxObj = (ctx && typeof ctx === "object") ? ctx : { country: ctx || "" };
        const part = parseInt(ctxObj.part) || 0;
        if (part > 0 && !theirs.some((b) => b.season === part) && !mine.some((a) => a.season === part)) return -1;

        const y = parseInt(year), iy = parseInt(item.year);
        let yearScore = 8; // nguồn thiếu năm -> không dùng năm để loại, nhưng điểm thấp
        if (y >= 1900 && iy >= 1900) {
          const diff = Math.abs(y - iy);
          if (diff > 1) return -1;
          yearScore = diff === 0 ? 30 : 12;
        }
        const mineCodes = _countryCodesOf([ctxObj.country]);
        const theirCodes = _countryCodesOf(item.country);
        let countryScore = 8;
        if (mineCodes.size && theirCodes.size) {
          let hit = false; mineCodes.forEach((c) => { if (theirCodes.has(c)) hit = true; });
          if (!hit) return -1;
          countryScore = 22;
        } else if (mineCodes.size && item._countryChecked && !theirCodes.size) return -1;

        // Khớp mờ/substring CHỈ chấp nhận khi đã tra detail, năm khớp exact và cùng quốc gia.
        if (nameScore < 100 && !(yearScore === 30 && countryScore === 22 && item._countryChecked)) return -1;
        if (nameScore < 78 && yearScore !== 30) return -1;
        return nameScore + yearScore + countryScore + (item._countryChecked ? 4 : 0) + 4;
      }

function _isSameFilm(names, year, item, ctx) {
        return _filmScore(names, year, item, ctx) >= 60;
      }

/** Lý do loại ngắn gọn để log khi không tìm được phim khớp (phục vụ kiểm tra import). */
function _filmRejectReason(names, year, item, ctx) {
        if (!item) return "không có dữ liệu";
        const ctxObj = (ctx && typeof ctx === "object") ? ctx : { country: ctx || "" };
        const mine = [];
        (names || []).forEach((v) => _aliasList(v).forEach((a) => {
          const i = _splitSeason(a);
          if (i.key.length >= 3) mine.push(i);
        }));
        const theirs = _itemTitleInfos(item);
        if (!mine.length || !theirs.length) return "thiếu tên để so khớp";
        const ms = new Set(mine.map((i) => i.season || 1));
        const ts = new Set(theirs.map((i) => i.season || 1));
        if (![...ts].some((s) => ms.has(s))) return "khác phần/mùa (season)";
        const part = parseInt(ctxObj.part) || 0;
        if (part > 0 && !ts.has(part) && !ms.has(part)) return `khác phần (cần phần ${part})`;
        const y = parseInt(year), iy = parseInt(item.year);
        if (y >= 1900 && iy >= 1900 && Math.abs(y - iy) > 1) return `lệch năm (${iy} vs ${y})`;
        const mc = _countryCodesOf([ctxObj.country]), tc = _countryCodesOf(item.country);
        if (mc.size && tc.size) {
          let hit = false; mc.forEach((c) => { if (tc.has(c)) hit = true; });
          if (!hit) return `khác quốc gia (${[...tc].join("/")} vs ${[...mc].join("/")})`;
        }
        const sc = _filmScore(names, year, item, ctx);
        return sc >= 60 ? "" : `tên không đủ khớp (điểm ${sc})`;
      }

async function _enrichCountryForCandidates(api, items, names, year) {
        const cands = (items || []).filter((it) => !_countryCodesOf(it.country).size && _isSameFilm(names, year, it)).slice(0, 6);
        await Promise.all(cands.map(async (it) => {
          try { const d = await api.detail(it.slug); if (d?.movie?.country) it.country = d.movie.country; } catch (e) {}
          it._countryChecked = true;
        }));
      }

function _guardFilmCountry(prefix, movie, srcName) {
        const mine = document.getElementById(prefix + "-country")?.value || "";
        if (!mine) return true;
        const codes = _countryCodesOf(movie && movie.country);
        const label = ((movie && movie.country) || []).map((c) => (c && c.name) || c).join(", ");
        const info = `${movie.name || "?"} (${movie.origin_name || "?"}, ${movie.year || "?"}, ${label || "không rõ quốc gia"})`;
        console.log("[GUARD]", srcName, info, "| form country =", mine);
        if (codes.size && !codes.has(mine)) {
          toast(`⛔ Bỏ qua: phim ${srcName} thuộc quốc gia khác — ${info}`);
          return false;
        }
        if (!codes.size) return window.confirm(`${srcName} không ghi quốc gia cho phim:\n${info}\n\nĐây có đúng phim bạn cần không? (OK = vẫn điền)`);
        return true;
      }

async function _pickVerifiedFilm(api, items, names, year, country, opts) {
        opts = opts || {};
        const ctx = (country && typeof country === "object" && "country" in country)
          ? Object.assign({}, country, { part: opts.part || 0 })
          : _filmCtx(country, opts.origin || "");
        ctx.part = opts.part || 0;
        const keyNames = (opts.names && opts.names.length) ? opts.names : names;
        const verified = (it) => _isSameFilm(keyNames, year, it, ctx);
        // 0) Slug đã lưu cho nguồn này: gọi thẳng detail, không cần search index.
        if (opts.slug) {
          try {
            const d0 = await api.detail(opts.slug);
            if (d0?.movie && verified(_asChecked(d0.movie))) {
              console.log("[MATCH][slug]", opts.source || "", opts.slug, "|", d0.movie.name, "/", d0.movie.origin_name);
              return { pick: Object.assign({ slug: opts.slug }, d0.movie), detail: d0, score: _filmScore(keyNames, year, _asChecked(d0.movie), ctx) };
            }
          } catch (e) { console.warn("[MATCH][slug] lỗi", opts.source, opts.slug, e); }
        }
        await _enrichCountryForCandidates(api, items, names, year);
        const ok = (items || []).filter(verified);
        if (!ok.length) {
          const why = (items || []).slice(0, 8).map((it) => ({
            slug: it.slug || "", name: it.name || it.origin_name || "",
            year: it.year || "", score: _filmScore(keyNames, year, it, ctx),
            reason: _filmRejectReason(keyNames, year, it, ctx),
          }));
          if (why.length) console.warn("[LOẠI]", opts.source || "", "không có ứng viên khớp:", why);
          return null;
        }
        const y = parseInt(year);
        ok.sort((a, b) => {
          const sa = _filmScore(keyNames, year, a, ctx), sb = _filmScore(keyNames, year, b, ctx);
          if (sb !== sa) return sb - sa;
          return (parseInt(b.year) === y) - (parseInt(a.year) === y);
        });
        for (const it of ok) {
          const d = await api.detail(it.slug);
          if (d?.movie && verified(_asChecked(d.movie))) {
            console.log("[MATCH]", opts.source || "", it.slug, "|", d.movie.name, "/", d.movie.origin_name, "|", d.movie.year, "|", JSON.stringify(d.movie.country));
            return { pick: it, detail: d, score: _filmScore(keyNames, year, _asChecked(d.movie), ctx) };
          }
          console.warn("[LOẠI][detail]", opts.source || "", it.slug, _filmRejectReason(keyNames, year, _asChecked(d.movie || {}), ctx));
        }
        return null;
      }

function _sameNameInfo(a, b) {
        if ((a.season || 1) !== (b.season || 1)) return false;
        if (a.key === b.key) return true;
        const s = a.key.length <= b.key.length ? a : b, l = s === a ? b : a;
        return s.key.length >= 8 && l.key.indexOf(s.key) !== -1 && s.key.length / l.key.length >= 0.6;
      }

function _filmIdentityKeys(names) {
        return _filmNameInfos(names).map((i) => i.key + "|" + (i.season || 1));
      }

function _getExistingFilmKeys() {
        const s = new Set();
        (typeof MOVIES !== "undefined" ? MOVIES : []).forEach((m) => _filmIdentityKeys([m.title, m.titleEn]).forEach((k) => s.add(k)));
        return s;
      }

function _isDupFilmItem(it, keySet, add) {
        const ks = _filmIdentityKeys([it.name, it.origin_name]);
        if (ks.some((k) => keySet.has(k))) return true;
        if (add) ks.forEach((k) => keySet.add(k));
        return false;
      }

function _stripSeasonText(s) {
        return String(s || "").replace(/\s*[\(\[\-:]?\s*(?:phần|phan|mùa|mua|season|part|series)\s*\d{1,2}\s*[\)\]]?/ig, " ").replace(/\s{2,}/g, " ").trim();
      }

/* ===== NHẬN DIỆN PHIM NHIỀU PHẦN (kể cả khi tên 2 phần KHÁC NHAU) =====
   Tín hiệu dùng cùng lúc: tên gốc/tên Việt đã bỏ nhãn phần, các vế sau dấu ":" / "-",
   alias cách nhau bằng dấu phẩy, tên nhóm đã lưu của phim kia, season/phần, quốc gia,
   năm và cả các phim vừa import trong phiên này (chưa kịp bấm Lưu). */
const SERIES_DRAFT_KEY = "np_series_drafts_v1";
const SERIES_STOP_WORDS = new Set(["the", "and", "of", "va", "cua", "de", "y", "en", "la", "le", "phim", "phan", "mua", "season", "part", "tap"]);

function _seriesDraftLoad() {
        try {
          const a = JSON.parse(localStorage.getItem(SERIES_DRAFT_KEY) || "[]");
          return Array.isArray(a) ? a.filter((x) => x && x.title).slice(-60) : [];
        } catch (e) { return []; }
      }

function _seriesDraftAdd(f) {
        if (!f || !f.title) return;
        const item = {
          title: f.title, titleEn: f.titleEn || "", year: f.year || "",
          countries: (f.countries && f.countries.length) ? f.countries.slice() : (f.country ? [f.country] : []),
          seriesGroup: f.seriesGroup || "", partNumber: f.partNumber || "",
          // Id của nguồn là tín hiệu mạnh nhất khi tên 2 phần khác nhau hoàn toàn.
          tmdbId: f.tmdbId || (f.extra && f.extra.tmdbId) || "",
          imdbId: f.imdbId || (f.extra && f.extra.imdbId) || "",
          sourceSlug: f.sourceSlug || (f.extra && f.extra.sourceSlug) || {},
          ts: Date.now(),
        };
        const same = (x) => String(x.title || "").toLowerCase().trim() === String(item.title).toLowerCase().trim()
          && String(x.titleEn || "").toLowerCase().trim() === String(item.titleEn).toLowerCase().trim();
        const list = _seriesDraftLoad().filter((x) => !same(x));
        list.push(item);
        try { localStorage.setItem(SERIES_DRAFT_KEY, JSON.stringify(list.slice(-60))); } catch (e) {}
      }

/** Cập nhật bản nháp đã gộp nhóm (chưa lưu Supabase) để lần import sau vẫn nhận ra. */
function _seriesDraftUpdate(draft, patch) {
        if (!draft || !draft.title) return;
        const list = _seriesDraftLoad().map((x) => {
          const same = String(x.title || "").toLowerCase().trim() === String(draft.title || "").toLowerCase().trim()
            && String(x.titleEn || "").toLowerCase().trim() === String(draft.titleEn || "").toLowerCase().trim();
          return same ? Object.assign({}, x, patch, { ts: Date.now() }) : x;
        });
        try { localStorage.setItem(SERIES_DRAFT_KEY, JSON.stringify(list.slice(-60))); } catch (e) {}
      }

/** Phim đã lưu thì bỏ khỏi danh sách nháp, tránh hiện trùng 1 phim ở 2 nguồn gợi ý. */
function _seriesDraftRemove(f) {
        if (!f || !f.title) return;
        const list = _seriesDraftLoad().filter((x) => !(
          String(x.title || "").toLowerCase().trim() === String(f.title || "").toLowerCase().trim()
          && String(x.titleEn || "").toLowerCase().trim() === String(f.titleEn || "").toLowerCase().trim()
        ));
        try { localStorage.setItem(SERIES_DRAFT_KEY, JSON.stringify(list.slice(-60))); } catch (e) {}
      }

function _seriesDraftRenameGroup(oldName, newName) {
        const key = String(oldName || "").toLowerCase().trim();
        const list = _seriesDraftLoad().map((x) => String(x.seriesGroup || "").toLowerCase().trim() === key
          ? Object.assign({}, x, { seriesGroup: newName }) : x);
        try { localStorage.setItem(SERIES_DRAFT_KEY, JSON.stringify(list.slice(-60))); } catch (e) {}
      }

/** Tên nhóm chuẩn = tên gốc (titleEn/origin_name), bỏ nhãn phần/năm và lấy vế Latin đầu tiên. */
function _seriesOriginalName(x) {
        const clean = (v) => {
          let s = _stripSeasonText(String(v || ""));
          s = s.replace(/[\(\[\s]*(?:19|20)\d{2}[\)\]\s]*/g, " ").trim();
          s = s.replace(/(?:^|\s)[2-9]\s*$/, "").trim();
          // "(tSeason 1)" kiểu cũ để lại " (t" -> bỏ mảnh ngoặc đơn lẻ.
          s = s.replace(/[\(\[]\s*[a-z0-9]{0,3}\s*[\)\]]?\s*$/i, "").trim();
          s = s.replace(/\.\s*$/, "").trim();
          // Chỉ tách ở dấu " - " có khoảng trắng, ':' / '|' / '/' hoặc ". " — không cắt "Cha-Cha-Cha".
          const parts = s.split(/\s*(?::|：|\||\/|\s[-–—]\s|\.\s)\s*/).map((p) => p.trim()).filter(Boolean);
          if (parts.length > 1) {
            const latin = parts.findIndex((p) => /[a-z]{2,}/i.test(p));
            s = parts[latin >= 0 ? latin : parts.length - 1];
          }
          return s.replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/g, "").trim();
        };
        const raws = [
          x && x.titleEn, x && x.origin_name, x && x.original_name, x && x.name_en,
          x && x.extra && x.extra.titleEn, x && x.title,
        ];
        for (const raw of raws) { const s = clean(raw); if (s.length >= 3) return s; }
        return "";
      }

function _seriesFingerprints(names) {
        const keys = [], tokenSets = [];
        const add = (raw) => {
          const v = normalizeStr(String(raw || "")).replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
          if (v.length < 4) return;
          const key = v.replace(/[^a-z0-9]+/g, "");
          if (key.length >= 4 && keys.indexOf(key) < 0) keys.push(key);
          const words = v.split(" ").filter((w) => w.length >= 3 && !SERIES_STOP_WORDS.has(w) && !/^\d+$/.test(w));
          if (words.length >= 2 && !tokenSets.some((s) => s.length === words.length && s.every((w, i) => w === words[i]))) tokenSets.push(words);
        };
        (names || []).forEach((raw) => _aliasList(raw).forEach((alias) => {
          let s = String(alias || "");
          // Nhãn phụ/phần/năm/số tập: [Mùa 2], (Season 2), "Phần 1", "S02", "2nd season", số đuôi...
          s = s.replace(/[\(\[]\s*(?:vietsub|thuyet minh|long tieng|phu de|full hd|hd|4k|cam|full|hoan tat|hoan thanh|\d+\s*\/\s*\d+|(?:19|20)\d{2})[^\)\]]*[\)\]]/gi, " ");
          s = s.replace(/\b[t]?(?:phan|phần|mua|mùa|season|part|series|ss)\s*0?\d{1,2}\b/gi, " ");
          s = s.replace(/\b\d+(?:st|nd|rd|th)\s*(?:season|part)\b/gi, " ");
          s = s.replace(/\bs0?\d{1,2}\b/gi, " ");
          s = s.replace(/\s+[1-9]\s*$/, " ");
          s = s.replace(/[\[\]\(\)]/g, " ").replace(/\s+/g, " ").trim();
          add(s);
          // "The Witch: Part 2 The Other One" -> cũng thử "The Witch"
          s.split(/\s*(?::|\s[-–—]\s|\|)\s*/).forEach((part) => add(part));
        }));
        return { keys, tokenSets };
      }

function _seriesPartOf(x) {
        const explicit = parseInt(x && x.partNumber) || 0;
        if (explicit) return explicit;
        const a = _splitSeason(x && x.title), b = _splitSeason(x && x.titleEn);
        return a.season || b.season || 0;
      }

function _seriesCountryCodes(x) {
        const list = (x && x.countries && x.countries.length) ? x.countries : [(x && x.country) || ""];
        return _countryCodesOf(list);
      }

/** Id/from nguồn: bằng chứng mạnh khi tên 2 phần KHÔNG giống nhau. */
function _seriesTmdbId(x) {
        const v = (x && x.tmdbId) || (x && x.extra && x.extra.tmdbId) || "";
        return String(v).replace(/^(tv|movie)[-:]?/i, "").trim();
      }
function _seriesImdbId(x) {
        const v = (x && x.imdbId) || (x && x.extra && x.extra.imdbId) || "";
        return String(v).trim().toLowerCase();
      }
function _seriesBaseSlugs(x) {
        const s = (x && x.sourceSlug) || (x && x.extra && x.extra.sourceSlug) || {};
        const out = [];
        Object.keys(s || {}).forEach((k) => {
          let v = String(s[k] || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
          // Bỏ đuôi/khối "phan-1", "season-2", "mua-2", "2" để so sánh gốc của 2 phần.
          v = v.replace(/(?:^|-)(?:phan|mua|season|part|ss)[-]?\d+/g, "").replace(/-\d+$/, "").replace(/^-+|-+$/g, "");
          if (v.length >= 6 && out.indexOf(v) < 0) out.push(v);
        });
        return out;
      }
function _seriesMetaScore(a, b) {
        let score = 0; const reasons = [];
        const ta = _seriesTmdbId(a), tb = _seriesTmdbId(b);
        if (ta && tb && ta === tb) { score = Math.max(score, 100); reasons.push("cùng TMDB ID " + ta); }
        const ia = _seriesImdbId(a), ib = _seriesImdbId(b);
        if (ia && ib && ia === ib) { score = Math.max(score, 70); reasons.push("cùng IMDb ID"); }
        const sa = _seriesBaseSlugs(a), sb = _seriesBaseSlugs(b);
        if (sa.some((x) => sb.indexOf(x) >= 0)) { score = Math.max(score, 55); reasons.push("cùng slug gốc các nguồn"); }
        const ga = String((a && a.seriesGroup) || "").toLowerCase().trim();
        const gb = String((b && b.seriesGroup) || "").toLowerCase().trim();
        if (ga && gb && ga === gb) { score = Math.max(score, 95); reasons.push("cùng nhóm đã lưu"); }
        return { score, reason: reasons.join(" · ") };
      }

/** Điểm 2 phim có cùng franchise. Trả null khi chắc KHÔNG phải 2 phần của nhau. */
function _seriesScorePair(a, b) {
        const A = _seriesFingerprints([a.title, a.titleEn, a.seriesGroup]);
        const B = _seriesFingerprints([b.title, b.titleEn, b.seriesGroup]);
        const meta = _seriesMetaScore(a, b);
        let name = -1, reason = meta.reason;
        for (const k of A.keys) if (B.keys.indexOf(k) >= 0) { name = 100; reason = meta.reason || "cùng tên gốc"; break; }
        if (name < 0) for (const k of A.keys) for (const l of B.keys) {
          if (k.length < 8 || l.length < 8) continue;
          const short = k.length <= l.length ? k : l, long = short === k ? l : k;
          if (long.indexOf(short) >= 0) {
            const ratio = short.length / long.length;
            if (ratio >= 0.72) { name = Math.max(name, Math.round(68 + 24 * ratio)); reason = meta.reason || "tên gần gióng"; }
          }
        }
        if (name < 0) for (const ta of A.tokenSets) for (const tb of B.tokenSets) {
          const setB = new Set(tb), hit = ta.filter((w) => setB.has(w));
          const ratio = hit.length / Math.min(ta.length, tb.length);
          if (hit.length >= 2 && ratio >= 0.8) {
            name = Math.max(name, 64 + hit.length * 4); reason = meta.reason || "trùng từ khóa tên";
          }
        }
        // Tên khác nhau vẫn được nhận diện nếu cùng TMDB/IMDb/slug gốc/nhóm đã lưu.
        if (name < 0 && meta.score < 50) return null;
        const base = Math.max(name, meta.score);
        if (meta.score > name && meta.reason) reason = meta.reason + " · tên khác nhau";

        const ca = _seriesCountryCodes(a), cb = _seriesCountryCodes(b);
        let countryOk = false;
        if (ca.size && cb.size) {
          ca.forEach((c) => { if (cb.has(c)) countryOk = true; });
          if (!countryOk) return null; // khác quốc gia -> không gộp
        }
        const pa = _seriesPartOf(a), pb = _seriesPartOf(b);
        if (pa && pb && pa === pb) return null; // cùng phần -> là trùng phim, không phải phần khác
        const ya = parseInt(a.year) || 0, yb = parseInt(b.year) || 0;
        const gap = (ya && yb) ? Math.abs(ya - yb) : 0;
        if (gap > 15) return null;

        let score = base + (countryOk ? 15 : 0) + (pa && pb ? 20 : 0) + (gap <= 6 ? 5 : 0) - gap * 0.3;
        if (a.seriesGroup && b.seriesGroup && _seriesFingerprints([a.seriesGroup]).keys.some((k) => _seriesFingerprints([b.seriesGroup]).keys.indexOf(k) >= 0)) score += 10;
        return { score, reason: reason || "cùng tên gốc", partA: pa, partB: pb, group: b.seriesGroup || "", nameDifferent: name < 0 };
      }

/** Danh sách phim/thư viện + bản import gần đây khớp franchise của f, xếp theo điểm. */
function _findSeriesMatches(f, opts) {
        const pool = (opts && opts.pool) || (typeof MOVIES !== "undefined" ? MOVIES : []).concat(_seriesDraftLoad());
        const threshold = (opts && opts.threshold) || 70;
        const myKeys = _filmIdentityKeys([f && f.title, f && f.titleEn]);
        const out = [], seen = new Set();
        (pool || []).forEach((m) => {
          if (!m) return;
          const key = m.id != null ? "id:" + m.id
            : "t:" + String(m.title || "").toLowerCase().trim() + "|" + String(m.titleEn || "").toLowerCase().trim();
          if (seen.has(key)) return; seen.add(key);
          if (f && f.id != null && m.id != null && String(f.id) === String(m.id)) return;
          const theirKeys = _filmIdentityKeys([m.title, m.titleEn]);
          if (myKeys.some((k) => theirKeys.indexOf(k) >= 0)) return; // chính nó, không phải phần khác
          const s = _seriesScorePair(f || {}, m);
          if (s && s.score >= threshold) out.push(Object.assign({ movie: m }, s));
        });
        return out.sort((x, y) => y.score - x.score);
      }

function _searchQueriesFor(list, limit) {
        const out = [];
        const cap = limit || 10;
        const add = (t) => {
          t = String(t || "").replace(/\s+/g, " ").trim();
          if (t.length >= 3 && out.indexOf(t) === -1 && out.length < cap) out.push(t);
        };
        // Giữ NGUYÊN tên có "Phần/Mùa/Season" (query ưu tiên), rồi mới thử bản bỏ phần,
        // bản không dấu và từng alias trong tên gốc. Trước đây chỉ bỏ season -> hay trúng phần cũ.
        (list || []).forEach((raw) => {
          _aliasList(raw).forEach((t) => {
            add(t);
            add(_deaccent(t));
            const b = _stripSeasonText(t);
            add(b);
            add(_deaccent(b));
          });
        });
        return out;
      }

async function _getKKPhimFullDataForSync(m) {
        const empty = { movie: null, serverData: [], serverDataDub: [] };
        const names = [m.title, m.titleEn];
        if (!names.some((n) => (n || "").trim())) return empty;
        try {
          const ctx = _filmCtx(m.country, m.titleEn);
          let detail = null;
          // 1) Slug đã lưu (extra.sourceSlug) -> gọi thẳng detail, vẫn kiểm tra lại tên/phần.
          // 2) Nếu slug cũ trỏ nhầm mới tìm lại theo NHIỀU query (giữ nguyên "Phần/Mùa").
          const found = await _pickVerifiedFilm(KKPhimAPI, [], names, m.year, ctx, {
            slug: _sourceSlugFor(m, "kk"), source: "kk", part: m.partNumber,
          });
          if (found) detail = found.detail;
          if (!found) {
            const queries = _searchQueriesFor([m.titleEn, m.title]);
            let alt = null;
            for (const q of queries) {
              const res = await KKPhimAPI.search(q);
              alt = await _pickVerifiedFilm(KKPhimAPI, res?.data?.items || [], names, m.year, ctx, {
                source: "kk", part: m.partNumber,
              });
              if (alt) break;
            }
            if (!alt) {
              console.warn("[SYNC SV2] KKPhim không có phim khớp tên:", m.title, "/", m.titleEn);
              return empty;
            }
            detail = alt.detail;
            _sourceSlugSet(m, "kk", alt.pick.slug);
          }
          return {
            movie: detail.movie,
            serverData: pickVietsubServerData(detail?.episodes || [], _extractEpNum(detail.movie?.episode_current)),
            serverDataDub: pickDubServerData(detail?.episodes || []),
          };
        } catch (e) {
          console.warn("[SYNC SV2] Lỗi tìm KKPhim cho", m.title, e);
          return empty;
        }
      }

async function _getKKPhimServerDataForSync(m) {
        const { serverData } = await _getKKPhimFullDataForSync(m);
        return serverData;
      }

async function _getKKPhimDubForSync(m) {
        const { serverDataDub } = await _getKKPhimFullDataForSync(m);
        return serverDataDub;
      }

async function _getVodPhimFullDataForSync(m) {
        const empty = { movie: null, serverData: [], serverDataDub: [] };
        const names = [m.title, m.titleEn];
        if (!names.some((n) => (n || "").trim())) return empty;
        try {
          const ctx = _filmCtx(m.country, m.titleEn);
          let detail = null;
          const found = await _pickVerifiedFilm(VodPhimAPI, [], names, m.year, ctx, {
            slug: _sourceSlugFor(m, "vp"), source: "vp", part: m.partNumber,
          });
          if (found) detail = found.detail;
          if (!found) {
            const queries = _searchQueriesFor([m.titleEn, m.title]);
            let alt = null;
            for (const q of queries) {
              const res = await VodPhimAPI.search(q);
              alt = await _pickVerifiedFilm(VodPhimAPI, res?.data?.items || [], names, m.year, ctx, {
                source: "vp", part: m.partNumber,
              });
              if (alt) break;
            }
            if (!alt) {
              console.warn("[SYNC SV3] VodPhim không có phim khớp tên:", m.title, "/", m.titleEn);
              return empty;
            }
            detail = alt.detail;
            _sourceSlugSet(m, "vp", alt.pick.slug);
          }
          return {
            movie: detail.movie,
            serverData: pickVietsubServerData(detail?.episodes || [], _extractEpNum(detail.movie?.episode_current)),
            serverDataDub: pickDubServerData(detail?.episodes || []),
          };
        } catch (e) {
          console.warn("[SYNC SV3] Lỗi tìm VodPhim cho", m.title, e);
          return empty;
        }
      }

async function _getVodPhimServerDataForSync(m) {
        const { serverData } = await _getVodPhimFullDataForSync(m);
        return serverData;
      }

async function _getVodPhimDubForSync(m) {
        const { serverDataDub } = await _getVodPhimFullDataForSync(m);
        return serverDataDub;
      }

async function _findOphimSlugByTitle(m) {
        const names = [m.title, m.titleEn];
        const queries = _searchQueriesFor([m.title, m.titleEn]);
        if (!queries.length) return null;
        try {
          // Chỉ nhận khi khớp tên CHÍNH XÁC (tên Việt hoặc tên gốc) + năm không lệch.
          // Không dùng khớp "gần đúng" vì dễ nhận nhầm sang phim/phần khác.
          for (const q of queries) {
            const data = await MovieAPI.search(q, 10);
            const found = await _pickVerifiedFilm(MovieAPI, data?.data?.items || [], names, m.year, _filmCtx(m.country, m.titleEn), {
              source: "nc", part: m.partNumber,
            });
            if (found) { _sourceSlugSet(m, "nc", found.pick.slug); return found.pick.slug; }
          }
          return null;
        } catch (e) {
          return null;
        }
      }

/* ===== TỰ ĐIỀN TẬP + LINK SV1 (NguonC) CÒN THIẾU KHI MỞ TRANG QUẢN LÍ =====
   Quét phim bộ còn tập thiếu link SV1 (link), tự tìm đúng phim trên NguonC
   (khớp tên + năm + quốc gia), rồi CHỈ điền/link các tập đang trống + thêm tập
   mới NguonC có mà DB chưa có — KHÔNG bao giờ ghi đè link đã có, KHÔNG xóa tập. */
let _sv1AutoRunning = false;
async function autoFillMissingSV1() {
  if (_sv1AutoRunning || _syncRunning) return;
  _sv1AutoRunning = true;
  try {
    if (!(await ensureAllEpisodes())) return;
    const targets = MOVIES.filter((m) =>
      m.type !== "movie" && m._epLoaded !== false &&
      Array.isArray(m.episodes) && m.episodes.some((e) => !e || !e.link)
    );
    if (!targets.length) return;
    console.info(`[SV1] ${targets.length} phim thiếu link SV1 (NguonC) — tự điền ở nền...`);
    let filledFilms = 0, filledEps = 0, notFound = 0;
    for (const m of targets) {
      if (_syncRunning) break; // admin bấm sync thủ công -> nhường lại
      try {
        const names = [m.title, m.titleEn];
        const ctx = _filmCtx(m.country, m.titleEn);
        ctx.part = m.partNumber || 0;
        const same = (d) => !!(d && d.movie && _isSameFilm(names, m.year, d.movie, ctx));
        let slug = m.ophimSlug || "";
        let data = slug ? await MovieAPI.detail(slug) : null;
        if (!same(data)) {
          // slug trống hoặc trỏ sai phim -> thử tìm lại theo tên (khớp chính xác)
          const alt = await _findOphimSlugByTitle(m);
          if (alt && alt !== slug) {
            const d2 = await MovieAPI.detail(alt);
            if (same(d2)) { data = d2; slug = alt; }
          }
        }
        if (!same(data)) {
          notFound++;
          console.warn(`[SV1] ${m.title}: không tìm/khớp được phim trên NguonC (bỏ qua, không đụng link cũ)`);
          continue;
        }
        const serverData = pickVietsubServerData(data.episodes || [], _extractEpNum(data.movie.episode_current));
        const serverDataDub = pickDubServerData(data.episodes || []);
        if (!serverData.length && !serverDataDub.length) { notFound++; continue; }
        if (slug && slug !== m.ophimSlug) _sourceSlugSet(m, "nc", slug); // gắn slug đã verify để lần sau gọi thẳng detail
        const part = m.partNumber || 0;
        const byKey = {}, byKeyDub = {};
        serverData.forEach((ep, i) => {
          const k = _epKey(ep.name || ("Tập " + (i + 1)), part);
          if (!byKey[k]) byKey[k] = ep;
        });
        serverDataDub.forEach((ep, i) => {
          const k = _epKey(ep.name || ("Tập " + (i + 1)), part);
          if (!byKeyDub[k]) byKeyDub[k] = ep;
        });
        let n = 0;
        const merged = (m.episodes || []).map((e) => {
          if (!e || !e.name) return e;
          const k = _epKey(e.name, part), out = Object.assign({}, e);
          if (!e.link && byKey[k] && byKey[k].link_embed) { out.link = byKey[k].link_embed; n++; }
          if (!e.linkDub && byKeyDub[k] && byKeyDub[k].link_embed) { out.linkDub = byKeyDub[k].link_embed; n++; }
          return out;
        });
        // Tập NguonC có nhưng DB chưa có -> thêm vào (các server khác giữ nguyên)
        const have = new Set(merged.filter(Boolean).map((e) => _epKey(e.name, part)));
        const addEp = (ep) => {
          const nm = ep.name || "", k = _epKey(nm, part);
          if (!nm || have.has(k)) return;
          have.add(k);
          const row = { name: nm, link: "", link2: "", link3: "" };
          if (ep.link_embed) { row.link = ep.link_embed; n++; }
          const dub = byKeyDub[k];
          if (dub && dub.link_embed) { row.linkDub = dub.link_embed; n++; }
          merged.push(row);
        };
        serverData.forEach(addEp);
        serverDataDub.forEach(addEp);
        if (!n) continue;
        if (merged.every((x) => x && _extractEpNum(x.name) > 0)) merged.sort((a, b) => _extractEpNum(a.name) - _extractEpNum(b.name));
        // Ghi CHỈ cột episodes để không đụng các cột khác của phim
        const res = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?id=eq.${m.id}`, {
          method: "PATCH",
          headers: SB_HEADERS,
          body: JSON.stringify({ episodes: JSON.stringify(merged), ophim_slug: m.ophimSlug || null, extra: m.extra || null }),
        });
        if (!res.ok) {
          console.warn(`[SV1] ${m.title}: ghi DB lỗi ${res.status}`, await res.text());
          continue;
        }
        m.episodes = merged;
        filledFilms++; filledEps += n;
        console.log(`[SV1] ${m.title}: đã điền ${n} tập SV1 từ NguonC (slug: ${slug})`);
        await new Promise((r) => setTimeout(r, 300));
      } catch (e) {
        console.warn(`[SV1] ${m.title}: lỗi`, e);
      }
    }
    if (filledFilms) toast(`✅ Đã tự điền SV1 (NguonC) cho ${filledFilms} phim (${filledEps} tập)`);
    console.info(`[SV1] Xong: ${filledFilms} phim / ${filledEps} tập được điền, ${notFound} phim không tìm thấy trên NguonC.`);
  } catch (e) {
    console.warn("autoFillMissingSV1 lỗi:", e);
  } finally {
    _sv1AutoRunning = false;
  }
}

async function _syncFromKKPhimOnly(m) {
        // Fallback khi phim không có trên NguonC: lấy tập mới + SV2 (KKPhim) + SV3 (VodPhim).
        const kk = await _getKKPhimFullDataForSync(m);
        const vp = await _getVodPhimFullDataForSync(m);
        const kkData = kk.serverData || [], vpData = vp.serverData || [];
        const kkDataDub = kk.serverDataDub || [], vpDataDub = vp.serverDataDub || [];
        if (!(kk.movie && (kkData.length || kkDataDub.length)) && !(vp.movie && (vpData.length || vpDataDub.length))) return false;
        const movie = (kkData.length >= vpData.length ? kk.movie : vp.movie) || kk.movie || vp.movie;

        const oldCurrentEp = m.currentEp || 0;
        // Danh sách tập hợp nhất (theo SỐ TẬP) từ KKPhim + VodPhim. SV1 LUÔN để trống
        // (SV1 chỉ dành cho NguonC). Không đụng tới M3U8.
        const part = m.partNumber || 0;
        const serverData = kkData.slice();
        {
          const haveKeys = new Set(serverData.map((ep, i) => _epKey(ep.name || ("Tập " + (i + 1)), part)));
          [vpData, kkDataDub, vpDataDub].forEach((list) => list.forEach((ep, i) => {
            const nm = ep.name || ("Tập " + (i + 1));
            const k = _epKey(nm, part);
            if (haveKeys.has(k)) return;
            haveKeys.add(k);
            serverData.push(Object.assign({}, ep, { name: nm }));
          }));
        }
        const newEmbedEps = serverData.map((ep, i) => ({ name: ep.name || ("Tập " + (i + 1)), link: "" }));
        const newLink2Eps = _alignLink2(newEmbedEps, kkData, part);
        const newLink3Eps = _alignLink2(newEmbedEps, vpData, part);
        const newLink2DubEps = _alignLink2(newEmbedEps, kkDataDub, part);
        const newLink3DubEps = _alignLink2(newEmbedEps, vpDataDub, part);

        m.episodes = mergeEpisodes(m.episodes, newEmbedEps, newLink2Eps, newLink3Eps, part, null, newLink2DubEps, newLink3DubEps);

        const curEp = movie.episode_current || "";
        const newLinkCount = Math.max(newLink2Eps.filter(Boolean).length, newLink3Eps.filter(Boolean).length);
        const curNum = Math.max(_extractEpNum(curEp) || newLinkCount || serverData.length, _maxLinkedEp(m.episodes));
        m.currentEp = curNum;
        const epStatus = (curEp.toLowerCase().includes("hoàn") || curEp.toLowerCase().includes("full")) ? "Hoàn thành" : "Đang chiếu";
        // Tổng tập <= tập hiện tại mà vẫn "Đang chiếu" là dữ liệu sai từ trước -> xóa để sync sau tự lấy lại.
        if (epStatus === "Đang chiếu" && m.totalEp && m.totalEp <= curNum) m.totalEp = null;
        m.epStatus = epStatus;
        // Tổng tập: chỉ lấy từ nguồn (episode_total) hoặc tổng cũ. KHÔNG dùng số tập
        // đang có (serverData.length) làm tổng khi phim còn đang chiếu -> gây 4/4 sai.
        const _srcTotalKK = Math.max(parseInt(kk.movie?.episode_total) || 0, parseInt(vp.movie?.episode_total) || 0);
        let totalEpFromKK = _resolveTotalEp({ kk: _srcTotalKK, prev: m.totalEp || 0, cur: curNum, completed: epStatus === "Hoàn thành" });
        if (!totalEpFromKK && epStatus === "Hoàn thành") totalEpFromKK = serverData.length || 0; // phim đủ tập mới được dùng số tập có sẵn
        if (totalEpFromKK) m.totalEp = totalEpFromKK;
        const dispTotal = m.totalEp || 0;
        m.ep = epStatus === "Hoàn thành"
          ? ("Full " + (dispTotal || "") + (dispTotal ? " tập" : ""))
          : ("Tập " + curNum + (dispTotal ? "/" + dispTotal : ""));

        if (curNum > oldCurrentEp) m._hasNewEp = true;

        // Tự nhận chất lượng từ SV3 (VodPhim) nếu admin chưa tự đặt
        if (!m.quality) {
          const _qKK = _normQuality(kk.movie && kk.movie.quality);
          const _qVP = _normQuality(vp.movie && vp.movie.quality);
          m.quality = _qVP || (_qKK === "4K" ? "HD" : _qKK); // 4K chỉ tin từ nguồn SV3
        }

        await updateMovieToDB(m.id, m);
        return true;
      }

// Cache âm VodPhim chỉ nên sống vài giờ: 7 ngày khiến phim đã có trên VodPhim vẫn bị bỏ qua.
const _VP_MISS_KEY = "np_vp_miss_v1", _VP_MISS_TTL = 6 * 3600 * 1000;

/* ===== QUÉT CHẤT LƯỢNG TỪ NGUỒN SV3 (VodPhim) =====
   Chỉ nguồn SV3 có bản 4K. Với mỗi phim đang có SV3, gọi VodPhim API,
   đọc trường movie.quality (4K/HD, FHD được gộp về HD) rồi lưu vào cột `quality` của Supabase.
   Trang phim đọc cột này để hiện badge 4K/HD trên thẻ. */

// Chỉ còn 2 mức: "4K" / "HD" (FHD, FullHD, HD đều gộp về HD; giá trị lạ như CAM, SD -> bỏ qua)
function _normQuality(raw) {
  const s = String(raw || "").trim().toUpperCase().replace(/\s+/g, "");
  if (s.includes("4K")) return "4K";
  if (s.includes("FHD") || s.includes("FULLHD") || s === "HD") return "HD";
  return "";
}

/* Tự dò chất lượng cho MỘT phim (dùng khi thêm/sửa phim mới):
   - Ưu tiên nguồn SV3 (VodPhim) vì đó là nơi có bản 4K.
   - Phim CHƯA có SV3: không nhận 4K (4K chỉ xem được qua SV3) -> nhận HD từ KKPhim.
   - Admin đã tự chọn chất lượng trong form -> giữ nguyên, không tự dò. */
async function autoFillQuality(film) {
  if (!film || film.quality) return film && film.quality || "";
  let q = "";
  try {
    if (film.embedUrl3) {
      const vp = await _getVodPhimFullDataForSync(film);
      q = _normQuality(vp && vp.movie && vp.movie.quality);
    }
    if (!q) {
      const kk = await _getKKPhimFullDataForSync(film);
      q = _normQuality(kk && kk.movie && kk.movie.quality);
      if (q === "4K") q = "HD"; // chưa có SV3 -> không cam kết 4K
    }
  } catch (e) {
    console.warn("autoFillQuality lỗi:", e);
  }
  if (!q) return "";
  film.quality = q;
  if (film.id) {
    const ok = await updateMovieToDB(film.id, film);
    if (ok) {
      console.info("[QUALITY] Đã tự đặt", q, "cho", film.title);
      try { renderManageList(); } catch (_) {}
    }
  }
  return q;
}

/* Tự điền ĐIỂM IMDb (OMDb) cho phim mới thêm khi admin để trống ô "Đánh giá":
   chạy nền sau khi đã lưu phim, không chặn thêm phim. Ghi cả rating + extra.imdbId/imdbScore. */
async function autoFillImdb(film) {
  if (!film || !film.id) return "";
  const cur = String(film.rating || "").trim();
  if (cur && cur !== "N/A") return "";
  let hit = null;
  try {
    hit = await omdbLookup(film.titleEn, film.title, film.year);
  } catch (e) { console.warn("autoFillImdb lỗi:", e); }
  if (!hit) return "";
  film.rating = hit.rating;
  const oldExtra = film.extra && typeof film.extra === "object" ? film.extra : {};
  const body = { rating: hit.rating, extra: { ...oldExtra, imdbId: hit.imdbId, imdbScore: hit.rating } };
  try {
    let r = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?id=eq.${film.id}`, {
      method: "PATCH", headers: SB_HEADERS, body: JSON.stringify(body),
    });
    if (!r.ok) {
      // bảng thiếu cột extra -> chỉ ghi rating
      r = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?id=eq.${film.id}`, {
        method: "PATCH", headers: SB_HEADERS, body: JSON.stringify({ rating: hit.rating }),
      });
    }
    if (r.ok) {
      film.extra = body.extra;
      console.info("[IMDB] Đã tự đặt", hit.rating, "cho", film.title, hit.imdbId);
      try { renderManageList(); } catch (_) {}
      return hit.rating;
    }
  } catch (e) { console.warn("autoFillImdb PATCH lỗi:", e); }
  return "";
}

/* Tự sửa TỔNG SỐ TẬP cho MỘT phim bộ (chống hiển thị 4/4 khi phim chưa chiếu hết):
   - Chỉ đụng phim "Đang chiếu" mà tổng tập <= số tập hiện tại (dấu hiệu tổng bị lưu sai).
   - Lấy episode_total thật từ KKPhim / VodPhim; tổng mới phải LỚN HƠN tổng cũ mới ghi.
   - Admin tự đặt tổng tập trong form -> không tự sửa (chỉ chạy khi thêm/sync). */
async function autoFixTotalEp(film) {
  if (!film || film.type !== "series") return 0;
  if (film.epStatus === "Hoàn thành") return 0; // phim đủ tập thì tổng = số tập thật, không cần sửa
  const cur = film.currentEp || _extractEpNum(film.ep) || 0;
  const oldTotal = film.totalEp || 0;
  if (oldTotal > cur) return 0; // tổng vẫn lớn hơn số tập hiện tại -> dữ liệu ổn, không gọi nguồn
  let srcTotal = 0;
  try {
    const kk = await _getKKPhimFullDataForSync(film);
    const vp = await _getVodPhimFullDataForSync(film);
    srcTotal = Math.max(parseInt(kk.movie?.episode_total) || 0, parseInt(vp.movie?.episode_total) || 0);
  } catch (e) {
    console.warn("autoFixTotalEp lỗi:", e);
    return 0;
  }
  if (!srcTotal || srcTotal <= oldTotal || srcTotal <= cur) return 0; // nguồn không cho tổng lớn hơn -> giữ nguyên
  film.totalEp = srcTotal;
  film.ep = "Tập " + (cur || srcTotal) + "/" + srcTotal;
  let saved = 0;
  if (film.id) {
    const ok = await updateMovieToDB(film.id, film);
    if (ok) {
      saved = srcTotal;
      console.info("[TOTAL] Đã sửa tổng tập", film.title, ":", oldTotal, "->", srcTotal);
      try { renderManageList(); } catch (_) {}
    }
  }
  return saved;
}

async function scanSV3Quality() {
  if (_syncRunning) { toast("⏳ Đang sync, vui lòng đợi xong đã..."); return; }
  if (!isAdmin()) { toast("❌ Chỉ admin mới dùng được tính năng này!"); return; }
  // Kiểm tra cột quality đã tồn tại chưa (chưa chạy SQL ở Supabase thì báo ngay, không quét mất công)
  try {
    const chk = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?select=quality&limit=1`, { headers: SB_HEADERS });
    if (!chk.ok) {
      toast("❌ Bảng chưa có cột quality — hãy chạy SQL ở Supabase: ALTER TABLE movies ADD COLUMN quality text;");
      return;
    }
  } catch (e) {
    toast("❌ Không kiểm tra được cột quality, thử lại sau");
    return;
  }

  // Mọi phim CHƯA có quality (kể cả phim cũ không có SV3) — phim SV3 thiếu quality cũng nằm trong đây
  const targets = MOVIES.filter(m => m.uploaded && !m.quality);
  if (!targets.length) { toast("✅ Tất cả phim đã có chất lượng, không còn gì để quét."); return; }
  const nSv3 = targets.filter(m => m.embedUrl3).length;

  _syncRunning = true;
  const btn = document.getElementById("scanquality-btn");
  const progress = document.getElementById("autofill-progress");
  const currentEl = document.getElementById("autofill-current");
  const totalEl = document.getElementById("autofill-total");
  const barEl = document.getElementById("autofill-bar");
  const modeLabel = document.getElementById("autofill-mode-label");
  if (btn) { btn.disabled = true; btn.textContent = "⏳ Đang quét..."; }
  if (modeLabel) modeLabel.textContent = "Đang quét chất lượng (SV3 + KKPhim)";
  if (barEl) barEl.style.background = "#ffb84d";
  if (progress) progress.style.display = "block";
  if (totalEl) totalEl.textContent = targets.length;
  if (currentEl) currentEl.textContent = "0";
  if (barEl) barEl.style.width = "0%";
  toast(`🔍 Đang quét ${targets.length} phim chưa có chất lượng (${nSv3} phim có SV3)...`);

  let done = 0, saved = 0, found4k = 0, notFound = 0;
  try {
    for (const m of targets) {
      if (currentEl) currentEl.textContent = done + 1;
      try {
        let q = "";
        if (m.embedUrl3) {
          // Phim có SV3 -> nguồn SV3 (VodPhim) quyết định, nơi có bản 4K thật
          const { movie } = await _getVodPhimFullDataForSync(m);
          q = _normQuality(movie && movie.quality);
        }
        if (!q) {
          // Chưa có SV3 (hoặc VodPhim không có phim này) -> KKPhim; 4K từ KKPhim không tin vì thiếu SV3
          const { movie } = await _getKKPhimFullDataForSync(m);
          const qk = _normQuality(movie && movie.quality);
          q = (qk === "4K") ? "HD" : qk;
        }
        if (q) {
          m.quality = q;
          const ok = await updateMovieToDB(m.id, m);
          if (ok) saved++;
          if (q === "4K") found4k++;
        } else {
          notFound++;
          console.warn("[QUÉT] Không lấy được quality:", m.title);
        }
      } catch (e) {
        notFound++;
        console.warn("[QUÉT] Lỗi:", m.title, e);
      }
      done++;
      if (barEl) barEl.style.width = Math.round((done / targets.length) * 100) + "%";
      await new Promise(r => setTimeout(r, 100)); // giãn nhịp để không bị nguồn chặn
    }
    toast(`✅ Quét xong: ${saved} phim cập nhật · ${found4k} phim 4K · ${notFound} phim không lấy được quality`);
  } catch (e) {
    console.error("Quét chất lượng lỗi:", e);
    toast("❌ Quét lỗi: " + ((e && e.message) || "không rõ"));
    if (progress) progress.style.display = "none";
  } finally {
    _syncRunning = false;
    if (btn) { btn.disabled = false; btn.textContent = "🔍 Quét Chất Lượng (phim cũ)"; }
    setTimeout(() => { if (progress) progress.style.display = "none"; }, 2500);
    renderManageList();
  }
}

function _vpMissLoad() { try { return JSON.parse(localStorage.getItem(_VP_MISS_KEY) || "{}") || {}; } catch (e) { return {}; } }

function _vpMissSave(o) { try { localStorage.setItem(_VP_MISS_KEY, JSON.stringify(o)); } catch (e) {} }

function _vpMissIsRecent(id) { const ts = _vpMissLoad()[id]; return !!ts && (Date.now() - ts) < _VP_MISS_TTL; }

function _vpMissMark(id) { const o = _vpMissLoad(); o[id] = Date.now(); _vpMissSave(o); }

function _vpMissClear(id) { const o = _vpMissLoad(); if (o[id]) { delete o[id]; _vpMissSave(o); } }

function _needsSv3Only(m) {
        if (!m.uploaded || _vpMissIsRecent(m.id)) return false;
        if (m.type === "movie") return !m.embedUrl3 || !m.embedUrl3Dub;
        return (m.episodes || []).some((e) => e && (!e.link3 || !e.link3Dub));
      }

async function _syncSv3Only(m) {
        const { movie, serverData, serverDataDub } = await _getVodPhimFullDataForSync(m);
        if (!movie || (!serverData.length && !(serverDataDub || []).length)) { _vpMissMark(m.id); return false; }
        let changed = false;
        if (m.type === "movie") {
          if (!m.embedUrl3 && serverData[0]?.link_embed) { m.embedUrl3 = serverData[0].link_embed; changed = true; }
          if (!m.embedUrl3Dub && (serverDataDub || [])[0]?.link_embed) { m.embedUrl3Dub = serverDataDub[0].link_embed; changed = true; }
        } else {
          const eps = m.episodes || [], part = m.partNumber || 0;
          const aligned = _alignLink2(eps, serverData, part);
          const alignedDub = _alignLink2(eps, serverDataDub || [], part);
          eps.forEach((e, i) => {
            if (e && !e.link3 && aligned[i]) { e.link3 = aligned[i]; changed = true; }
            if (e && !e.link3Dub && alignedDub[i]) { e.link3Dub = alignedDub[i]; changed = true; }
          });
          // Nguồn có tập thuyết minh mà DB chưa có -> thêm dòng mới (chỉ SV3)
          const have = new Set(eps.map((e) => _epKey(e && e.name || "", part)));
          (serverDataDub || []).forEach((ep) => {
            const nm = ep.name || "", k = _epKey(nm, part);
            if (!nm || have.has(k)) return;
            have.add(k);
            eps.push({ name: nm, link: "", link2: "", link3: "", link3Dub: ep.link_embed || "" });
            changed = true;
          });
        }
        // Vừa có SV3 -> tự đọc luôn chất lượng từ nguồn này (nơi có bản 4K)
        const _q = _normQuality(movie.quality);
        if (_q && !m.quality) { m.quality = _q; changed = true; }
        if (changed && !(await updateMovieToDB(m.id, m))) throw new Error("lưu Supabase lỗi: " + (updateMovieToDB.lastError || ""));
        if (changed) _vpMissClear(m.id); else _vpMissMark(m.id); // không điền thêm được gì -> vài giờ sau thử lại
        return changed;
      }

let _syncRunning = false;

async function batchAutoFillLinks() {
        if (_syncRunning) { toast("⏳ Đang sync, vui lòng đợi xong nhé..."); return; }
        if (!isAdmin()) { toast("❌ Chỉ admin mới dùng được tính năng này!"); return; }
        _syncRunning = true;
        // Phản hồi NGAY khi bấm (trước đây nút đứng im trong lúc tải danh sách tập -> tưởng chưa nhận)
        const _btn = document.getElementById("syncepisode-btn");
        if (_btn) { _btn.disabled = true; _btn.textContent = "⏳ Đang chuẩn bị..."; }
        try {
          await _batchAutoFillLinksInner();
        } catch (e) {
          console.error("Sync lỗi:", e);
          toast("❌ Sync lỗi: " + ((e && e.message) || "không rõ"));
          const p = document.getElementById("autofill-progress");
          if (p) p.style.display = "none";
        } finally {
          _syncRunning = false;
          if (_btn) { _btn.disabled = false; _btn.textContent = "⚡ Sync Tập Mới"; }
        }
      }

async function _batchAutoFillLinksInner() {
        if (!(await ensureAllEpisodes())) { toast("❌ Chưa tải xong danh sách tập, thử lại sau vài giây"); return; }

        // Chỉ sync phim bộ đang ở trạng thái "Đang chiếu" (chưa hoàn thành).
        // Không loại phim thiếu ophimSlug nữa — những phim này (VD thêm ban đầu
        // từ KKPhim) sẽ được thử tự tìm slug OPhim theo tên ở vòng lặp bên dưới.
        const needsSync = m => {
          if (!m.uploaded || m.type === "movie") return false;
          // Phim bị đánh dấu "Hoàn thành" nhầm (số tập hiện tại < tổng số tập) vẫn phải được sync lại
          if (m.epStatus === "Hoàn thành" && m.totalEp && (m.currentEp || 0) < m.totalEp) return true;
          return m.epStatus !== "Hoàn thành";
        };
        const normalTargets = MOVIES.filter(needsSync);
        // Phim đã hoàn thành / phim lẻ còn thiếu SV3 -> chỉ bổ sung SV3 (xem _syncSv3Only)
        const sv3OnlySet = new Set(MOVIES.filter((m) => !normalTargets.includes(m) && _needsSv3Only(m)));
        const targets = normalTargets.concat(Array.from(sv3OnlySet));

        if (!targets.length) {
          toast("ℹ️ Không có phim nào cần sync.");
          return;
        }

        const syncBtn = document.getElementById("syncepisode-btn");
        const progress = document.getElementById("autofill-progress");
        const currentEl = document.getElementById("autofill-current");
        const totalEl = document.getElementById("autofill-total");
        const barEl = document.getElementById("autofill-bar");
        const modeLabel = document.getElementById("autofill-mode-label");

        if (syncBtn) syncBtn.disabled = true;
        if (syncBtn) syncBtn.textContent = "⏳ Đang sync...";
        if (barEl) barEl.style.background = "#6496ff";
        if (modeLabel) modeLabel.textContent = "Đang sync tập mới";
        progress.style.display = "block";
        totalEl.textContent = targets.length;
        currentEl.textContent = "0";
        barEl.style.width = "0%";

        let done = 0, success = 0, failed = 0, notFound = 0;
        const _failedList = []; // "tên phim — lý do" để xem trong F12
        const updatedMovies = [];
        const _syncLagging = [];

        for (const m of targets) {
          currentEl.textContent = done + 1;
          m._hasNewEp = false; // reset cờ "có tập mới" mỗi lượt (trước đây dính mãi -> báo tập mới lặp lại)
          try {
            if (sv3OnlySet.has(m)) {
              try { if (await _syncSv3Only(m)) success++; } catch (e) { console.warn("[SYNC SV3] Lỗi:", m.title, e); failed++; _failedList.push(`${m.title} — SV3: ${(e && e.message) || "lỗi không rõ"}`); }
              done++; barEl.style.width = Math.round((done / targets.length) * 100) + "%";
              await new Promise(res => setTimeout(res, 350));
              continue;
            }
            let slug = m.ophimSlug;
            let changed = false;
            if (!slug) {
              // Phim chưa gắn OPhim slug (thêm ban đầu từ KKPhim chẳng hạn) —
              // thử tự tìm trên NguonC theo tên, gắn lại nếu tìm thấy để lần
              // sync sau dùng luôn, không cần tìm lại.
              slug = await _findOphimSlugByTitle(m);
              if (!slug) {
                console.warn(`[SYNC] "${m.title}" / "${m.titleEn}": KHÔNG tìm thấy trên NguonC theo tên (sẽ chỉ sync SV2 từ KKPhim). Thử bấm "Cập nhật từ OPhim" trong form sửa để gắn đúng phim.`);
                // Phim này không (hoặc chưa) có trên NguonC — KHÔNG tính là
                // lỗi. Vẫn thử đồng bộ tập mới + SV2 trực tiếp từ KKPhim,
                // SV1 giữ nguyên trống (xem _syncFromKKPhimOnly).
                try {
                  const handled = await _syncFromKKPhimOnly(m);
                  if (handled) { success++; if (m._hasNewEp) updatedMovies.push(m); }
                  else notFound++; // KKPhim cũng không có gì để lấy
                } catch (e) {
                  console.warn("[SYNC] Lỗi sync KKPhim-only:", m.title, e);
                  notFound++;
                }
                done++; barEl.style.width = Math.round((done / targets.length) * 100) + "%";
                await new Promise(res => setTimeout(res, 350));
                continue;
              }
              _sourceSlugSet(m, "nc", slug);
              changed = true; // lưu ngay slug đã verify (extra.sourceSlug), kể cả khi chưa có tập mới
            }
            let data = await MovieAPI.detail(slug);
            let movie = data?.movie;
            let eps = data?.episodes || [];
            if (!movie) {
              // Slug đã lưu không còn mở được (NguonC đổi tên/slug phim, vd bỏ "(Phần 1)") -> tìm lại slug theo tên rồi thử lại
              const altSlug = await _findOphimSlugByTitle(m);
              if (altSlug && altSlug !== slug) {
                const dAlt = await MovieAPI.detail(altSlug);
                if (dAlt?.movie) {
                  console.log(`[SYNC] "${m.title}": slug cũ "${slug}" không còn -> dùng slug mới "${altSlug}"`);
                  slug = altSlug; _sourceSlugSet(m, "nc", altSlug); changed = true;
                  data = dAlt; movie = dAlt.movie; eps = dAlt.episodes || [];
                }
              }
            }
            if (!movie) {
              // Vẫn không có trên NguonC -> vẫn đồng bộ tập mới + SV2/SV3 từ KKPhim/VodPhim (giữ nguyên slug, phòng NguonC chỉ tạm lỗi)
              try {
                const handled = await _syncFromKKPhimOnly(m);
                if (handled) { success++; if (m._hasNewEp) updatedMovies.push(m); }
                else { failed++; _failedList.push(`${m.title} — không có trên NguonC (slug: ${slug}) và KKPhim/VodPhim cũng không có`); }
              } catch (e) {
                failed++; _failedList.push(`${m.title} — ${(e && e.message) || "lỗi không rõ"}`);
              }
              done++; barEl.style.width = Math.round((done / targets.length) * 100) + "%";
              await new Promise(res => setTimeout(res, 350));
              continue;
            }

            // XÁC MINH slug đúng phim trước khi điền SV1 — kể cả với ophimSlug
            // đã lưu sẵn từ trước (có thể bị gán sai do lỗi matching cũ). Nếu
            // tên phim NguonC trả về không khớp tên đang lưu, coi như phim này
            // KHÔNG có trên NguonC: gỡ slug sai, bỏ qua lượt sync này (không
            // đụng vào SV1 hiện tại) để tránh điền nhầm link phim khác vào SV1.
            const _hasName = !!((m.title || m.titleEn || "").trim());
            // Slug đang lưu ra phim khác tên -> thử tìm lại slug đúng trên NguonC (khớp "Phần 1"/không "Phần")
            // trước khi kết luận phim không có trên NguonC.
            if (_hasName && !_isSameFilm([m.title, m.titleEn], m.year, movie, _filmCtx(m.country, m.titleEn))) {
              const alt = await _findOphimSlugByTitle(m);
              if (alt && alt !== slug) {
                const d2 = await MovieAPI.detail(alt);
                if (d2?.movie && _isSameFilm([m.title, m.titleEn], m.year, d2.movie, _filmCtx(m.country, m.titleEn))) {
                  slug = alt; _sourceSlugSet(m, "nc", alt); changed = true;
                  data = d2; movie = d2.movie; eps = d2.episodes || [];
                }
              }
            }
            if (_hasName && !_isSameFilm([m.title, m.titleEn], m.year, movie, _filmCtx(m.country, m.titleEn))) {
              console.warn("[SYNC] Slug không khớp tên phim, gỡ ophimSlug sai:", m.title, "-> NguonC trả về:", movie.name);
              if (m.ophimSlug || (m.extra && m.extra.sourceSlug && m.extra.sourceSlug.nc)) {
                m.ophimSlug = "";
                if (m.extra && m.extra.sourceSlug) delete m.extra.sourceSlug.nc;
                await updateMovieToDB(m.id, m);
              }
              // Không có slug NguonC đúng — vẫn thử đồng bộ tập mới + SV2 từ
              // KKPhim, không tính là lỗi (xem _syncFromKKPhimOnly).
              try {
                const handled = await _syncFromKKPhimOnly(m);
                if (handled) { success++; if (m._hasNewEp) updatedMovies.push(m); }
                else notFound++;
              } catch (e) {
                console.warn("[SYNC] Lỗi sync KKPhim-only:", m.title, e);
                notFound++;
              }
              done++; barEl.style.width = Math.round((done / targets.length) * 100) + "%";
              await new Promise(res => setTimeout(res, 350));
              continue;
            }

            // Ưu tiên lấy server Vietsub (nếu có nhiều server Vietsub thì lấy server nhiều tập nhất),
            // tránh lấy nhầm server Lồng Tiếng/Thuyết Minh dù server đó có nhiều tập hơn.
            let serverData = pickVietsubServerData(eps, _extractEpNum(movie.episode_current));
            let serverDataDub = pickDubServerData(eps);
            const isMovie = movie.type === "single";
            console.log(`[SYNC][NguonC] "${m.title}" | slug=${slug} | NguonC trả: "${movie.name}" / "${movie.origin_name}" | báo: "${movie.episode_current}" | servers: ${eps.map(s => (s.server_name || "?") + "=" + (s.server_data || []).length).join(", ") || "(không có)"} | chọn ${serverData.length} tập: ${serverData.map(e => e.name).join(",")}`);
            let oldCurrentEp = 0; // khai báo ở scope ngoài để dùng được cả bên dưới

            if (isMovie) {
              const ep0 = serverData[0], dub0 = serverDataDub[0];
              if (ep0) {
                if (ep0.link_m3u8) { m.m3u8Url = ep0.link_m3u8; changed = true; }
                if (ep0.link_embed) { m.embedUrl = ep0.link_embed; changed = true; }
              }
              if (!m.embedUrlDub && dub0?.link_embed) { m.embedUrlDub = dub0.link_embed; changed = true; }
              if (!m.m3u8UrlDub && dub0?.link_m3u8) { m.m3u8UrlDub = dub0.link_m3u8; changed = true; }
              // Chỉ tự điền ô đang trống, không ghi đè link admin đã chọn tay.
              const kkMovieFull = await _getKKPhimFullDataForSync(m);
              const vpMovieFull = await _getVodPhimFullDataForSync(m);
              const kkSd = kkMovieFull.serverData || [], kkDub = kkMovieFull.serverDataDub || [];
              const vpSd = vpMovieFull.serverData || [], vpDub = vpMovieFull.serverDataDub || [];
              if (!m.embedUrl2 && _kkEpLink(kkSd[0])) { m.embedUrl2 = _kkEpLink(kkSd[0]); changed = true; }
              if (!m.embedUrl2Dub && _kkEpLink(kkDub[0])) { m.embedUrl2Dub = _kkEpLink(kkDub[0]); changed = true; }
              if (!m.embedUrl3 && vpSd[0]?.link_embed) { m.embedUrl3 = vpSd[0].link_embed; changed = true; }
              if (!m.embedUrl3Dub && vpDub[0]?.link_embed) { m.embedUrl3Dub = vpDub[0].link_embed; changed = true; }
              if (!m.quality) {
                const _vpQ = _normQuality(vpMovieFull.movie && vpMovieFull.movie.quality);
                const _kkQ = _normQuality(kkMovieFull.movie && kkMovieFull.movie.quality);
                const _q = _vpQ || (_kkQ === "4K" ? "HD" : _kkQ);
                if (_q) { m.quality = _q; changed = true; }
              }
            } else {
              // Lưu số tập cũ trước khi sync
              oldCurrentEp = m.currentEp || 0;
              console.log(`[SYNC] ${m.title}: oldCurrentEp=${oldCurrentEp}, ophimSlug=${m.ophimSlug}`);

              // Tìm SV2 bên KKPhim trước: nếu KKPhim có nhiều tập hơn NguonC thì lấy lại dữ liệu NguonC (bỏ cache)
              const _kkFull = await _getKKPhimFullDataForSync(m);
              const kkServerData = _kkFull.serverData || [];
              const kkDubData = _kkFull.serverDataDub || [];
              const _kkTotal = parseInt(_kkFull.movie?.episode_total) || 0;
              // SV3: lấy dữ liệu VodPhim (khớp tên + năm) để điền link3 và bổ sung tập mới hơn
              const _vpFull = await _getVodPhimFullDataForSync(m);
              const vpServerData = _vpFull.serverData || [];
              const vpDubData = _vpFull.serverDataDub || [];
              const _vpTotal = parseInt(_vpFull.movie?.episode_total) || 0;
              // Tự nhận chất lượng từ SV3 (nơi có bản 4K) nếu admin chưa tự đặt
              if (!m.quality) {
                const _vpQ = _normQuality(_vpFull.movie && _vpFull.movie.quality);
                if (_vpQ) { m.quality = _vpQ; changed = true; }
              }
              if (kkServerData.length > serverData.length) {
                const fresh = await MovieAPI.detail(slug, { minEps: kkServerData.length });
                if (fresh?.movie) {
                  const sd2 = pickVietsubServerData(fresh.episodes || [], Math.max(_extractEpNum(fresh.movie.episode_current), kkServerData.length));
                  const sd2Dub = pickDubServerData(fresh.episodes || []);
                  console.log(`[SYNC] "${m.title}": lấy lại NguonC bỏ cache -> ${sd2.length} tập (trước đó ${serverData.length})`);
                  if (sd2.length > serverData.length) { serverData = sd2; movie = fresh.movie; }
                  if (sd2Dub.length) serverDataDub = sd2Dub;
                }
              }
              const part = m.partNumber || 0;
              const newM3u8Eps = serverData.map((ep, i) => ({ name: ep.name || ("Tập " + (i + 1)), link: ep.link_m3u8 || "" }));
              const newEmbedEps = serverData.map((ep, i) => ({ name: ep.name || ("Tập " + (i + 1)), link: ep.link_embed || "" }));
              if (kkServerData.length > serverData.length) {
                console.warn(`[SYNC] "${m.title}": KKPhim đã có ${kkServerData.length} tập nhưng NguonC mới có ${serverData.length} tập → NguonC chưa đăng tập mới (không phải lỗi code).`);
                _syncLagging.push(`${m.title} (NguonC ${serverData.length}/KK ${kkServerData.length})`);
              }
              // KKPhim có thể đã có tập mới hơn NguonC: thêm các tập đó (SV1 trống, chỉ có SV2) thay vì bỏ sót
              // (so khớp theo SỐ TẬP, không theo vị trí, để 2 nguồn đặt tên tập khác nhau vẫn khớp)
              const addUnion = (list) => {
                const haveKeys = new Set(newEmbedEps.map(e => _epKey(e.name, part)));
                list.forEach((ep, i) => {
                  const nm = ep.name || ("Tập " + (i + 1));
                  const k = _epKey(nm, part);
                  if (haveKeys.has(k)) return;
                  haveKeys.add(k);
                  newEmbedEps.push({ name: nm, link: "" });
                  newM3u8Eps.push({ name: nm, link: "" });
                });
              };
              addUnion(kkServerData);
              addUnion(vpServerData);
              addUnion(serverDataDub);
              addUnion(kkDubData);
              addUnion(vpDubData);
              const newLink1DubEps = _alignLink2(newEmbedEps, serverDataDub, part);
              const newLink2Eps = _alignLink2(newEmbedEps, kkServerData, part);
              const newLink3Eps = _alignLink2(newEmbedEps, vpServerData, part);
              const newLink2DubEps = _alignLink2(newEmbedEps, kkDubData, part);
              const newLink3DubEps = _alignLink2(newEmbedEps, vpDubData, part);

              // Luôn merge: giữ link cũ + thêm tập mới (+ 6 nguồn link nếu tập đó còn trống)
              m.m3u8Episodes = mergeEpisodes(m.m3u8Episodes, newM3u8Eps, null, null, part);
              m.episodes = mergeEpisodes(m.episodes, newEmbedEps, newLink2Eps, newLink3Eps, part, newLink1DubEps, newLink2DubEps, newLink3DubEps);
              changed = true;

              const curEp = movie.episode_current || "";
              const newM3u8Count = newM3u8Eps.filter(e => e.link).length;
              const newEmbedCount = newEmbedEps.filter(e => e.link).length;
              const dubCount = Math.max(serverDataDub.length, kkDubData.length, vpDubData.length);
              const curNum = Math.max(_extractEpNum(curEp) || Math.max(newM3u8Count, newEmbedCount, dubCount), kkServerData.length, vpServerData.length, dubCount, _maxLinkedEp(m.episodes));
              m.currentEp = curNum;
              const epStatus = (curEp.toLowerCase().includes("hoàn") || curEp.toLowerCase().includes("full")) ? "Hoàn thành" : "Đang chiếu";
              m.epStatus = epStatus;
              const totalEpFromOphim = parseInt(movie.episode_total) || 0;
              // Không để NguonC ghi đè tổng số tập bằng số tập đang có (2/2) khi phim còn đang chiếu
              const _tot = _resolveTotalEp({ nguonc: totalEpFromOphim, kk: Math.max(_kkTotal, _vpTotal), prev: m.totalEp || 0, cur: curNum, completed: epStatus === "Hoàn thành" });
              if (_tot) m.totalEp = _tot;
              if (epStatus === "Đang chiếu" && m.totalEp && m.totalEp <= curNum) m.totalEp = null;
              const dispTotal = m.totalEp || 0;
              m.ep = epStatus === "Hoàn thành"
                ? ("Full " + (dispTotal || "") + (dispTotal ? " tập" : ""))
                : ("Tập " + curNum + (dispTotal ? "/" + dispTotal : ""));

              // Chỉ push thông báo nếu tập tăng lên so với trước
              console.log(`[SYNC] ${m.title}: curNum=${curNum}, oldCurrentEp=${oldCurrentEp}, hasNewEp=${curNum > oldCurrentEp}`);
              if (curNum > oldCurrentEp) m._hasNewEp = true;
            }

            if (changed) {
              const _okSave = await updateMovieToDB(m.id, m);
              if (!_okSave) {
                // trước đây lỗi lưu Supabase bị bỏ qua mà vẫn tính "thành công"
                failed++; _failedList.push(`${m.title} — lưu Supabase lỗi: ${updateMovieToDB.lastError || ""}`);
                done++; barEl.style.width = Math.round((done / targets.length) * 100) + "%";
                continue;
              }
              success++;
              if (m._hasNewEp) {
                console.log("[SYNC] Tập mới:", m.title, "old:", oldCurrentEp, "new:", m.currentEp);
                updatedMovies.push(m);
              } else {
                console.log("[SYNC] Không có tập mới:", m.title, "old:", oldCurrentEp, "cur:", m.currentEp);
              }
            }
          } catch(e) {
            console.warn("Sync lỗi phim:", m.title, e);
            failed++;
            _failedList.push(`${m.title} — ${(e && e.message) || "lỗi không rõ"}`);
          }
          done++;
          barEl.style.width = Math.round((done / targets.length) * 100) + "%";
          await new Promise(res => setTimeout(res, 350));
        }

        if (syncBtn) { syncBtn.disabled = false; syncBtn.textContent = "⚡ Sync Tập Mới"; }
        progress.style.display = "none";

        renderManageList();
        if (success > 0) showSyncBadge(success);
        if (updatedMovies.length) pushEpNotifs(updatedMovies);
        window._lastSyncFailed = _failedList;
        if (_failedList.length) console.error("[SYNC] LOI chi tiet:\n" + _failedList.join("\n"));
        if (_failedList.length) console.warn("[SYNC] ❌ Phim bị lỗi (" + _failedList.length + "):\n" + _failedList.join("\n"));
        if (_syncLagging.length) console.warn("[SYNC] Phim NguonC chậm tập hơn KKPhim:\n" + _syncLagging.join("\n"));
        toast(`✅ Sync xong! Cập nhật ${success} phim bộ.${_syncLagging.length ? ` ⏳ ${_syncLagging.length} phim NguonC chưa đăng tập mới (xem F12).` : ""}${notFound ? ` ℹ️ ${notFound} phim chưa có link mới.` : ""}${failed ? " ❌ " + failed + " lỗi: " + _failedList.map(function (x) { return x.split(" — ")[0]; }).slice(0, 3).join(", ") + (_failedList.length > 3 ? "…" : "") + " (chi tiết trong F12)." : ""}`);
      }

let currentManageTab = 'normal';

function switchFilmTab(tab) {
        const normalPanel = document.getElementById("normal-films-panel");
        const hotPanel = document.getElementById("hot-films-panel");
        const heroPanel = document.getElementById("hero-films-panel");
        const tabNormal = document.getElementById("tab-normal-films");
        const tabHot = document.getElementById("tab-hot-films");
        const tabHero = document.getElementById("tab-hero-films");
        const sharedSearchBox = document.getElementById("manage-search-box");

        currentManageTab = tab;

        // Reset tất cả panels & tabs
        [normalPanel, hotPanel, heroPanel].forEach(p => { if (p) p.style.display = 'none'; });
        [tabNormal, tabHot, tabHero].forEach(t => { if (t) { t.style.background = 'var(--card)'; t.style.color = 'var(--muted)'; } });

        // Hero có ô tìm kiếm riêng để thêm phim, nên ẩn ô tìm kiếm dùng chung
        // để khỏi gây hiểu lầm là có 2 ô tìm kiếm cùng lúc.
        if (sharedSearchBox) sharedSearchBox.style.display = (tab === 'hero') ? 'none' : '';

        if (tab === 'normal') {
          if (normalPanel) normalPanel.style.display = '';
          if (tabNormal) { tabNormal.style.background = 'var(--accent)'; tabNormal.style.color = '#000'; }
        } else if (tab === 'hot') {
          if (hotPanel) hotPanel.style.display = '';
          if (tabHot) { tabHot.style.background = 'var(--accent)'; tabHot.style.color = '#000'; }
          loadAdminOPhimHot();
        } else if (tab === 'hero') {
          if (heroPanel) heroPanel.style.display = '';
          if (tabHero) { tabHero.style.background = 'var(--accent)'; tabHero.style.color = '#000'; }
          renderHeroManageList();
          renderHeroSearchResults("");
        }

        // Áp lại đúng nội dung đang gõ trong ô tìm kiếm dùng chung cho tab vừa mở.
        const q = document.getElementById("manage-search-input")?.value || "";
        applyManageSearch(q);
      }

function applyManageSearch(query) {
        if (currentManageTab === 'normal') {
          filterNormalManageList(query);
        } else if (currentManageTab === 'hot') {
          filterAdminHotList(query);
        }
        // Tab 'hero' dùng ô tìm kiếm riêng (#hero-search-input), không đụng tới.
      }

function _getHeroCandidatePool() {
        return MOVIES.map(m => ({
          id: m.id, title: m.title || "", poster: m.poster || m.backdrop || "", year: m.year || "",
          type: m.type || "movie",
        }));
      }

function searchHeroCandidates(q) {
        renderHeroSearchResults(q);
      }

function renderHeroSearchResults(q) {
        const box = document.getElementById("hero-search-results");
        if (!box) return;
        const query = normalizeStr((q || "").trim());
        let pool = _getHeroCandidatePool();
        if (query) pool = pool.filter(m => normalizeStr(m.title).includes(query));
        // Không giới hạn số lượng hiển thị nữa — khung đã có scroll riêng (xem style
        // của #hero-search-results trong index.html: max-height + overflow-y:auto).

        if (!pool.length) {
          box.innerHTML = `<div class="hero-empty">${query ? "Không tìm thấy phim nào." : "Nhập tên phim để tìm và thêm vào Hero."}</div>`;
          return;
        }
        box.innerHTML = pool.map(m => {
          const already = HERO_SELECTION.some(s => s.id === m.id);
          return `<div class="hero-item">
              ${m.poster ? `<img class="hero-poster" src="${m.poster}" alt="" loading="lazy" decoding="async" onerror="this.style.display='none'">` : `<div class="hero-poster-ph">🎬</div>`}
              <div class="hero-info">
                <div class="hero-name">${escHtml(m.title)}</div>
                <div class="hero-sub">${m.year ? escHtml(m.year) + " · " : ""}${m.type === "series" ? "Phim bộ" : "Phim lẻ"}</div>
              </div>
              ${already ? `<span class="hero-added">✓ Đã thêm</span>` : `<button class="hero-add" onclick="addToHeroSelection(${m.id})">+ Thêm</button>`}
            </div>`;
        }).join("");
      }

function addToHeroSelection(id) {
        if (HERO_SELECTION.some(s => s.id === id)) return;
        HERO_SELECTION.unshift({ id }); // phim mới thêm luôn lên đầu danh sách
        renderHeroManageList();
        renderHeroSearchResults(document.getElementById("hero-search-input")?.value || "");
      }

function removeFromHeroSelection(index) {
        HERO_SELECTION.splice(index, 1);
        renderHeroManageList();
        renderHeroSearchResults(document.getElementById("hero-search-input")?.value || "");
      }

function moveHeroItem(index, dir) {
        const newIndex = index + dir;
        if (newIndex < 0 || newIndex >= HERO_SELECTION.length) return;
        [HERO_SELECTION[index], HERO_SELECTION[newIndex]] = [HERO_SELECTION[newIndex], HERO_SELECTION[index]];
        renderHeroManageList();
      }

let _heroDragIndex = null;

function heroDragStart(e, i) {
        _heroDragIndex = i;
        e.dataTransfer.effectAllowed = "move";
        try { e.dataTransfer.setData("text/plain", String(i)); } catch (err) {}
        e.currentTarget.style.opacity = "0.4";
      }

function heroDragOver(e, i) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (_heroDragIndex === null || _heroDragIndex === i) return;
        e.currentTarget.style.borderTop = "2px solid var(--accent)";
      }

function heroDragLeave(e) {
        e.currentTarget.style.borderTop = "";
      }

function heroDrop(e, i) {
        e.preventDefault();
        e.currentTarget.style.borderTop = "";
        if (_heroDragIndex === null || _heroDragIndex === i) return;
        const [moved] = HERO_SELECTION.splice(_heroDragIndex, 1);
        HERO_SELECTION.splice(i, 0, moved);
        _heroDragIndex = null;
        renderHeroManageList();
      }

function heroDragEnd(e) {
        e.currentTarget.style.opacity = "";
        _heroDragIndex = null;
        document.querySelectorAll("#hero-selected-list > div").forEach(el => (el.style.borderTop = ""));
      }

function renderHeroManageList() {
        const list = document.getElementById("hero-selected-list");
        const countEl = document.getElementById("hero-selected-count");
        if (!list) return;
        const pool = _getHeroCandidatePool();
        if (countEl) countEl.textContent = HERO_SELECTION.length;

        if (!HERO_SELECTION.length) {
          list.innerHTML = '<div class="hero-empty">Chưa chọn phim nào.<br>Web sẽ tự lấy tạm vài phim có ảnh nền để hiển thị.</div>';
          return;
        }
        list.innerHTML = HERO_SELECTION.map((sel, i) => {
          const m = pool.find(p => p.id === sel.id);
          const title = m ? m.title : "(Phim đã bị xoá)";
          const poster = m ? m.poster : "";
          return `<div class="hero-item" draggable="true"
              ondragstart="heroDragStart(event,${i})"
              ondragover="heroDragOver(event,${i})"
              ondragleave="heroDragLeave(event)"
              ondrop="heroDrop(event,${i})"
              ondragend="heroDragEnd(event)">
              <span class="hero-grip" title="Kéo để đổi vị trí">⠿</span>
              <span class="hero-no">${i + 1}</span>
              ${poster ? `<img class="hero-poster" src="${poster}" alt="" loading="lazy" decoding="async" onerror="this.style.display='none'">` : `<div class="hero-poster-ph">🎬</div>`}
              <div class="hero-info">
                <div class="hero-name">${escHtml(title)}</div>
                <div class="hero-sub">${m ? `${m.year ? escHtml(m.year) + " · " : ""}${m.type === "series" ? "Phim bộ" : "Phim lẻ"}` : "Không còn trong thư viện"}</div>
              </div>
              <div class="hero-acts">
                <button class="hero-btn edit" onclick="openHeroQuickEdit(${sel.id})" title="Sửa ảnh nền, logo & poster">✏️</button>
                <button class="hero-btn" onclick="moveHeroItem(${i},-1)" ${i === 0 ? "disabled" : ""} title="Lên">↑</button>
                <button class="hero-btn" onclick="moveHeroItem(${i},1)" ${i === HERO_SELECTION.length - 1 ? "disabled" : ""} title="Xuống">↓</button>
                <button class="hero-btn del" onclick="removeFromHeroSelection(${i})" title="Bỏ khỏi Hero">✕</button>
              </div>
            </div>`;
        }).join("");
      }

async function saveHeroSelection() {
        const btn = document.getElementById("hero-save-btn");
        if (btn) { btn.disabled = true; btn.textContent = "⏳ Đang lưu..."; }
        try {
          const ok = await saveHeroSelectionToDB();
          toast(ok ? "✅ Đã lưu danh sách Hero Banner!" : "❌ Lỗi lưu (kiểm tra đã tạo bảng app_settings trong Supabase chưa)");
        } catch (e) {
          toast("❌ Lỗi lưu Hero Banner: " + e.message);
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = "💾 Lưu thay đổi"; }
        }
      }

let _hqeId = null;

function hqePreviewBackdrop() {
        const url = (document.getElementById("hqe-backdrop")?.value || "").trim();
        const img = document.getElementById("hqe-backdrop-preview");
        if (!img) return;
        if (url) { img.src = url; } else { img.style.display = "none"; img.src = ""; }
      }

function hqePreviewLogo() {
        const url = (document.getElementById("hqe-logo")?.value || "").trim();
        const img = document.getElementById("hqe-logo-preview");
        if (!img) return;
        if (url) { img.referrerPolicy = "no-referrer"; img.src = url; } else { img.style.display = "none"; img.src = ""; }
      }

function hqePreviewPoster() {
        const url = (document.getElementById("hqe-poster")?.value || "").trim();
        const img = document.getElementById("hqe-poster-preview");
        if (!img) return;
        if (url) { img.src = url; } else { img.style.display = "none"; img.src = ""; }
      }

function _canLoadImage(url, timeoutMs) {
        return new Promise(resolve => {
          const im = new Image();
          const t = setTimeout(() => resolve(false), timeoutMs || 8000);
          im.onload = () => { clearTimeout(t); resolve(im.naturalWidth > 0 || /svg/i.test(url)); };
          im.onerror = () => { clearTimeout(t); resolve(false); };
          im.referrerPolicy = "no-referrer";
          im.src = url;
        });
      }

async function hqeHandleImageFile(file, field) {
        field = field || "backdrop";
        if (!file) return;
        if (file.size > 20 * 1024 * 1024) { toast("❗ Ảnh quá lớn (tối đa 20MB)"); return; }
        toast("⏳ Đang upload ảnh...");
        const kind = field === "logo" ? "logo" : field === "poster" ? "poster" : "backdrop";
        const folder = kind === "logo" ? "logos" : kind === "poster" ? "posters" : "backdrops";
        const targetInput = "hqe-" + kind;
        const previewFn = kind === "logo" ? hqePreviewLogo : kind === "poster" ? hqePreviewPoster : hqePreviewBackdrop;
        try {
          let { url, embedded } = await uploadOrEmbed(file, folder, kind);
          if (!embedded && !(await _canLoadImage(url))) {
            console.warn("[upload] Upload xong nhưng URL không mở được (bucket 'images' chưa Public?) -> nhúng ảnh trực tiếp");
            url = await downscaleToDataUrl(file, kind === "logo" ? 500 : kind === "poster" ? 600 : 1280, kind);
            embedded = true;
          }
          document.getElementById(targetInput).value = url;
          previewFn();
          toast(embedded ? _EMBED_WARN : "✅ Upload ảnh thành công!");
        } catch (e) {
          console.warn("Upload ảnh (hero) lỗi:", e);
          toast("❌ Upload ảnh thất bại: " + e.message);
        } finally {
          const inp = document.getElementById("hqe-" + field + "-file");
          if (inp) inp.value = "";
        }
      }

function openHeroQuickEdit(id) {
        const pool = _getHeroCandidatePool();
        const item = pool.find(p => p.id === id);
        const full = MOVIES.find(x => x.id === id);
        if (!full) { toast("❌ Không tìm thấy phim"); return; }

        _hqeId = id;

        const subtitle = document.getElementById("hqe-subtitle");
        if (subtitle) subtitle.textContent = (item ? item.title : full.title || "");

        const backdropVal = full.backdrop || "";
        const posterVal = full.poster || "";
        const logoVal = full.logo || "";

        document.getElementById("hqe-backdrop").value = backdropVal;
        document.getElementById("hqe-poster").value = posterVal;
        document.getElementById("hqe-logo").value = logoVal;
        hqePreviewBackdrop();
        hqePreviewPoster();
        hqePreviewLogo();

        const bg = document.getElementById("hero-quick-edit-modal-bg");
        if (bg) { bg.style.display = "flex"; document.body.style.overflow = "hidden"; }
      }

function closeHeroQuickEdit() {
        const bg = document.getElementById("hero-quick-edit-modal-bg");
        if (bg) bg.style.display = "none";
        document.body.style.overflow = "";
        _hqeId = null;
      }

async function saveHeroQuickEdit() {
        if (_hqeId === null) { toast("❌ Lỗi: không có ID phim"); return; }
        const backdrop = (document.getElementById("hqe-backdrop")?.value || "").trim() || null;
        const poster = (document.getElementById("hqe-poster")?.value || "").trim() || null;
        const logo = (document.getElementById("hqe-logo")?.value || "").trim() || null;

        const btn = document.getElementById("hqe-save-btn");
        if (btn) { btn.disabled = true; btn.textContent = "⏳ Đang lưu..."; }

        try {
          const table = SB_TABLE;
          let payload = { backdrop, logo, ...(poster ? { poster } : {}) };

          let res = await fetch(`${SB_URL}/rest/v1/${table}?id=eq.${_hqeId}`, {
            method: "PATCH",
            headers: { "apikey": SB_KEY, "Authorization": "Bearer " + (_authToken || SB_KEY), "Content-Type": "application/json", "Prefer": "return=minimal" },
            body: JSON.stringify(payload)
          });

          // Nếu bảng Supabase chưa có cột "logo" → PATCH sẽ lỗi. Thử lại không kèm logo
          // để ít nhất backdrop + mô tả vẫn lưu được, đồng thời báo cho admin biết cần tạo cột.
          let logoColumnMissing = false;
          if (!res.ok) {
            const errText = await res.text();
            let errMsg = errText;
            try { const j = JSON.parse(errText); errMsg = j.message || j.hint || errText; } catch(_) {}
            if (/logo/i.test(errMsg) && /column|does not exist|schema cache/i.test(errMsg)) {
              logoColumnMissing = true;
              payload = { backdrop, ...(poster ? { poster } : {}) };
              res = await fetch(`${SB_URL}/rest/v1/${table}?id=eq.${_hqeId}`, {
                method: "PATCH",
                headers: { "apikey": SB_KEY, "Authorization": "Bearer " + (_authToken || SB_KEY), "Content-Type": "application/json", "Prefer": "return=minimal" },
                body: JSON.stringify(payload)
              });
            }
            if (!res.ok) {
              const errText2 = logoColumnMissing ? errText : errText;
              let errMsg2 = errMsg;
              toast("❌ Lỗi lưu: " + errMsg2);
              return;
            }
          }

          // Cập nhật local
          const idx = MOVIES.findIndex(x => x.id === _hqeId);
          const posterPatch = poster ? { poster } : {};
          if (idx !== -1) MOVIES[idx] = { ...MOVIES[idx], backdrop, ...posterPatch, ...(logoColumnMissing ? {} : { logo }) };
          const idx2 = (typeof uploadedMovies !== "undefined") ? uploadedMovies.findIndex(x => x.id === _hqeId) : -1;
          if (idx2 !== -1) uploadedMovies[idx2] = { ...uploadedMovies[idx2], backdrop, ...posterPatch, ...(logoColumnMissing ? {} : { logo }) };

          if (logoColumnMissing) {
            toast("⚠️ Đã lưu ảnh nền & poster. Riêng LOGO chưa lưu được — cần thêm cột \"logo\" (kiểu text) vào bảng " + table + " trong Supabase.");
          } else {
            toast("✅ Đã lưu Hero (ảnh nền, poster, logo)!");
          }
          closeHeroQuickEdit();
          renderHeroManageList();
        } catch (e) {
          toast("❌ Lỗi: " + e.message);
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = "💾 Lưu"; }
        }
      }

function reloadAdminOPhimHot() {
        const list = document.getElementById("admin-hot-list");
        if (list) list.innerHTML = "";
        ADMIN_HOT_CACHE = [];
        _hotFetchState = null;
        _removeHotLoadMoreBtn();
        _loadPlainHotList();
      }

function _removeHotLoadMoreBtn() {
        const wrap = document.getElementById("admin-hot-loadmore-wrap");
        if (wrap) wrap.innerHTML = "";
      }

function _renderHotLoadMoreBtn() {
        const wrap = document.getElementById("admin-hot-loadmore-wrap");
        if (!wrap || !_hotFetchState) return;
        const exhausted = _hotFetchState.latestDone && _hotFetchState.kkDone && _hotFetchState.searchDone;
        wrap.innerHTML = exhausted
          ? `<div style="text-align:center;padding:10px;color:var(--muted);font-size:11.5px;">✅ Đã quét hết phim khớp bộ lọc hiện tại</div>`
          : `<button id="hot-loadmore-btn" onclick="_loadMoreFilteredHot()" style="width:100%;margin-top:2px;padding:9px;border-radius:6px;border:1px solid var(--border);background:#6496ff;color:#fff;font-size:12px;font-weight:700;cursor:pointer;font-family:inherit;">⬇ Tải thêm phim (${ADMIN_HOT_CACHE.length} đã tải)</button>`;
      }

let ADMIN_HOT_CACHE = [];

function renderAdminHotList(items, query) {
        const list = document.getElementById("admin-hot-list");
        if (!list) return;
        const q = normalizeStr((query || "").trim());
        const filtered = q
          ? items.filter(m => normalizeStr(m.name || m.origin_name || "").includes(q))
          : items;

        if (!filtered.length) {
          list.innerHTML = q
            ? `<div style="color:var(--muted);font-size:12px;text-align:center;padding:16px;">Không tìm thấy "<b>${query}</b>"</div>`
            : '<div style="color:var(--muted);font-size:12px;text-align:center;padding:16px;">Không tải được dữ liệu. <span style="cursor:pointer;color:var(--accent);" onclick="reloadAdminOPhimHot()">Thử lại</span></div>';
          return;
        }

        list.innerHTML = filtered.map(m => {
          const thumb = m.thumb_url || "";
          const name = m.name || m.origin_name || "Chưa có tên";
          const year = m.year || "";
          const typeLabel = m.type === "single" ? "Phim Lẻ" : "Phim Bộ";
          const alreadyAdded = MOVIES.some(lm => lm.title.toLowerCase() === name.toLowerCase() || _isSameFilm([lm.title, lm.titleEn], lm.year, { name: m.name, origin_name: m.origin_name, year: m.year }));
          const isKK = m._src === "kk";
          return `
              <div style="display:flex;align-items:center;gap:8px;background:var(--card);border-radius:6px;padding:6px 8px;border:1px solid ${alreadyAdded ? 'rgba(74,222,128,0.25)' : 'var(--border)'};">
                ${thumb
                  ? `<img src="${thumb}" alt="" loading="lazy" decoding="async" style="width:32px;height:46px;object-fit:cover;border-radius:3px;flex-shrink:0;" onerror="this.style.display='none'">`
                  : `<div style="width:32px;height:46px;background:var(--hover);border-radius:3px;display:flex;align-items:center;justify-content:center;font-size:14px;flex-shrink:0;">🎬</div>`}
                <div style="flex:1;min-width:0;">
                  <div style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${name}</div>
                  <div style="font-size:10px;color:var(--muted);margin-top:2px;">${year}${year ? ' · ' : ''}${typeLabel}${m._isAiring ? ' · <span style="color:#4ade80;font-weight:700;">🔴 Đang chiếu</span>' : ''}${isKK ? ' · <span style="color:#6496ff;font-weight:700;">KKPhim</span>' : ''}</div>
                  ${alreadyAdded ? '<div style="font-size:10px;color:#4ade80;font-weight:600;margin-top:1px;">✓ Đã có trong thư viện</div>' : ''}
                </div>
                ${alreadyAdded
                  ? `<span style="font-size:16px;flex-shrink:0;">✅</span>`
                  : `<button onclick="importHotMovie('${m.slug}','${isKK ? 'kk' : 'nc'}')" style="background:var(--accent);color:#000;border:none;border-radius:4px;padding:5px 10px;font-size:10px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;font-family:inherit;">+ Thêm</button>`
                }
              </div>`;
        }).join("");
      }

async function importHotMovie(slug, src) {
        if (src === "kk") {
          toast("⏳ Đang lấy thông tin phim từ KKPhim...");
          showUpload();
          await new Promise(r => setTimeout(r, 150));
          await importKKPhimAsPrimary(slug, "u");
        } else {
          await importOPhimFromHot(slug);
        }
      }

let _hotSearchDebounceTimer = null;

function filterAdminHotList(query) {
        const q = (query || "").trim();
        clearTimeout(_hotSearchDebounceTimer);
        if (!q) {
          // Không có từ khóa: hiển thị lại danh sách "Phim Hot" gợi ý đã tải
          if (ADMIN_HOT_CACHE.length) renderAdminHotList(ADMIN_HOT_CACHE, "");
          if (_hotFetchState) _renderHotLoadMoreBtn(); else _removeHotLoadMoreBtn();
          return;
        }
        _hotSearchDebounceTimer = setTimeout(() => _searchHotByKeyword(q), 350);
      }

async function _searchHotByKeyword(q) {
        const list = document.getElementById("admin-hot-list");
        _removeHotLoadMoreBtn();
        if (list) list.innerHTML = '<div style="color:var(--muted);font-size:12px;text-align:center;padding:16px;">⏳ Đang tìm "' + q + '"...</div>';
        try {
          const data = await MovieAPI.search(q, 20);
          const items = data?.data?.items || [];
          if (items.length) {
            renderAdminHotList(items, ""); // đã đúng từ khóa rồi, không cần lọc lại theo tên
            return;
          }
          // Không có trên NguonC -> thử tiếp KKPhim (nguồn thường cập nhật
          // phim mới nhanh hơn), giống cách ô "Thêm phim mới" đã làm.
          if (list) list.innerHTML = '<div style="color:var(--muted);font-size:12px;text-align:center;padding:16px;">⏳ Không có trên NguonC, đang thử KKPhim...</div>';
          const kkData = await KKPhimAPI.search(q);
          const kkItems = (kkData?.data?.items || []).map((m) => ({ ...m, _src: "kk" }));
          if (!kkItems.length) {
            if (list) list.innerHTML = `<div style="color:var(--muted);font-size:12px;text-align:center;padding:16px;">Không tìm thấy "<b>${q}</b>" trên cả NguonC lẫn KKPhim</div>`;
            return;
          }
          renderAdminHotList(kkItems, "");
        } catch (e) {
          if (list) list.innerHTML = '<div style="color:var(--muted);font-size:12px;text-align:center;padding:16px;">❌ Lỗi tìm kiếm. Thử lại.</div>';
        }
      }

function _readHotFilters() {
        const countryEl = document.getElementById("hot-filter-country");
        const typeEl = document.getElementById("hot-filter-type");
        const yearEl = document.getElementById("hot-filter-year");
        const animeEl = document.getElementById("hot-filter-noanime");
        if (!countryEl) return null;
        return {
          country: countryEl.value,
          type: typeEl ? typeEl.value : "",
          exactYear: yearEl && yearEl.value ? parseInt(yearEl.value) : 0,
          noAnime: animeEl ? animeEl.checked : false,
        };
      }

async function loadAdminOPhimHot() {
        const list = document.getElementById("admin-hot-list");
        if (!list) return;
        // Tránh load lại nếu đã có data (trừ khi bấm refresh / đổi bộ lọc)
        if (list.children.length > 0) return;
        await _loadPlainHotList();
      }

async function _loadPlainHotList() {
        const list = document.getElementById("admin-hot-list");
        const loading = document.getElementById("admin-hot-loading");
        if (!list) return;
        list.innerHTML = "";
        _hotFetchState = null;
        _removeHotLoadMoreBtn();
        if (loading) loading.style.display = "block";
        try {
          const existingSlugs = _getExistingOphimSlugs();
          const libKeys = _getExistingFilmKeys();
          const seen = new Set();
          const results = [];
          let scannedTotal = 0;
          let firstError = null;
          const maxPages = 15; // quét sâu hơn vì nhiều phim mới cập nhật có thể đã được thêm sẵn rồi
          // Duyệt các trang "phim mới cập nhật" cho tới khi đủ 20 phim MỚI (chưa có trong thư viện) — không lọc theo quốc gia/loại/năm.
          for (let page = 1; page <= maxPages && results.length < 20; page++) {
            const data = await MovieAPI.latest(page);
            if (data._error && firstError === null) firstError = data._error;
            const rawItems = data?.data?.items || [];
            if (!rawItems.length) break; // hết trang / API không trả gì thêm thì dừng
            scannedTotal += rawItems.length;
            const items = rawItems.filter(
              (it) => it.slug && !seen.has(it.slug) && !existingSlugs.has(it.slug) && !_isDupFilmItem(it, libKeys, false)
            );
            // _isDupFilmItem(..., true) ghi nhận tên -> bản "Phần 1" và bản không "Phần" của cùng phim chỉ hiện 1 lần
            items.forEach((it) => { seen.add(it.slug); if (_isDupFilmItem(it, libKeys, true)) return; it._freshOrder = results.length; results.push(it); });
          }
          if (loading) loading.style.display = "none";
          // Sắp xếp theo NĂM SẢN XUẤT giảm dần (phim mới ra lên đầu) — nếu năm
          // bằng nhau thì giữ đúng thứ tự "mới cập nhật" đã quét được.
          results.sort((a, b) => {
            const yb = parseInt(b.year) || 0, ya = parseInt(a.year) || 0;
            if (yb !== ya) return yb - ya;
            return (a._freshOrder ?? 0) - (b._freshOrder ?? 0);
          });
          ADMIN_HOT_CACHE = results.slice(0, 20);
          if (!ADMIN_HOT_CACHE.length) {
            let msg;
            if (firstError) {
              msg = `Không kết nối được tới nguồn phim (NguonC).<br><span style="font-size:10.5px;opacity:0.8;">Lỗi: ${firstError}</span>`;
            } else if (scannedTotal) {
              msg = `Đã quét ${scannedTotal} phim mới cập nhật nhưng tất cả đều đã có trong thư viện rồi.`;
            } else {
              msg = "Nguồn phim (NguonC) không trả về dữ liệu nào.";
            }
            list.innerHTML = `<div style="color:var(--muted);font-size:12px;text-align:center;padding:16px;">${msg} <span style="cursor:pointer;color:var(--accent);" onclick="reloadAdminOPhimHot()">Thử lại</span></div>`;
            return;
          }
          renderAdminHotList(ADMIN_HOT_CACHE, "");
        } catch (e) {
          if (loading) loading.style.display = "none";
          console.error("_loadPlainHotList error:", e);
          list.innerHTML = '<div style="color:var(--muted);font-size:12px;text-align:center;padding:16px;">❌ Lỗi tải dữ liệu: ' + (e.message || "không rõ") + '. <span style="cursor:pointer;color:var(--accent);" onclick="reloadAdminOPhimHot()">Thử lại</span></div>';
        }
      }

let _hotFetchState = null;

const HOT_PAGES_PER_CLICK = 15;

const HOT_BATCH_TARGET = 20;

const HOT_AUTO_MAX_MS = 45000;

async function applyAdminHotFilter() {
        const list = document.getElementById("admin-hot-list");
        if (!list) return;
        const filters = _readHotFilters();
        if (!filters || (!filters.country && !filters.type && !filters.exactYear && !filters.noAnime)) {
          toast("❗ Hãy chọn ít nhất một tiêu chí để lọc");
          return;
        }
        list.innerHTML = "";
        ADMIN_HOT_CACHE = [];
        _removeHotLoadMoreBtn();
        _hotFetchState = {
          filters,
          nextPage: 1,
          nextPageKK: 1,
          latestDone: false,
          kkDone: false,
          searchDone: false,
          seenSlugs: new Set(),
          searchLimit: 40,
          stats: { scanned: 0, country: 0, year: 0, anime: 0, type: 0, noData: 0, error: 0, passed: 0 },
          orderSeq: 0, // đếm tăng dần theo đúng thứ tự "mới cập nhật" thật sự đã quét,
          // dùng để SẮP XẾP LẠI danh sách trước khi hiển thị — đảm bảo phim mới
          // luôn lên đầu dù các trang được tải song song (xem _loadMoreFilteredHot).
        };
        await _autoLoadAllFilteredHot();
      }

async function _autoLoadAllFilteredHot() {
        const myState = _hotFetchState; // "chốt" đúng lượt lọc này, để nếu admin
        // bấm "Áp dụng" lần nữa (đổi bộ lọc) trong lúc đang quét thì vòng lặp
        // CŨ này tự dừng ngay, không chạy chồng lên lượt lọc MỚI.
        const startedAt = Date.now();
        while (_hotFetchState === myState && !(myState.latestDone && myState.kkDone && myState.searchDone)) {
          await _loadMoreFilteredHot();
          if (_hotFetchState !== myState) return; // lượt lọc đã bị thay bởi lượt khác
          if (Date.now() - startedAt > HOT_AUTO_MAX_MS) {
            if (!(myState.latestDone && myState.kkDone && myState.searchDone)) {
              toast("⏱️ Đã quét khá lâu — bấm \"Tải thêm\" để quét tiếp nếu cần thêm phim");
            }
            break;
          }
        }
      }

async function _loadMoreFilteredHot() {
        const list = document.getElementById("admin-hot-list");
        const loading = document.getElementById("admin-hot-loading");
        const st = _hotFetchState;
        if (!list || !st) return;
        const f = st.filters;
        const existingSlugs = _getExistingOphimSlugs();
        const libKeys = _getExistingFilmKeys();
        if (!st.filmKeys) st.filmKeys = new Set();   // phim đã hiện (cả NguonC lẫn KKPhim) — chống trùng giữa 2 nguồn
        const newItems = [];
        const btn = document.getElementById("hot-loadmore-btn");
        if (btn) { btn.disabled = true; btn.textContent = "⏳ Đang quét thêm..."; }
        if (!ADMIN_HOT_CACHE.length && loading) loading.style.display = "block";

        try {
          // Giai đoạn 1: quét tiếp các trang "phim mới cập nhật" — tải NHIỀU
          // trang CÙNG LÚC (thay vì từng trang một rồi mới sang trang kế) để
          // tận dụng độ trễ mạng, giúp lọc nhanh hơn hẳn so với trước (trước
          // đây mỗi trang phải đợi xong xuôi bước kiểm tra chi tiết mới tải
          // trang kế tiếp — đây chính là lý do "lọc" chậm hơn nhiều so với
          // "tìm phim theo tên", vì tìm theo tên chỉ cần đúng 1 lượt gọi API).
          const HOT_PAGE_CHUNK = 4; // số trang tải song song mỗi đợt (mỗi nguồn)
          let pagesScanned = 0;
          while (!(st.latestDone && st.kkDone) && newItems.length < HOT_BATCH_TARGET && pagesScanned < HOT_PAGES_PER_CLICK) {
            const remain = HOT_PAGES_PER_CLICK - pagesScanned;
            const chunkSize = Math.min(HOT_PAGE_CHUNK, remain);
            const candidateBatch = [];

            // --- Nguồn 1: NguonC ---
            if (!st.latestDone) {
              const pageNums = Array.from({ length: chunkSize }, (_, i) => st.nextPage + i);
              const pageDatas = await Promise.all(pageNums.map((p) => MovieAPI.latest(p).catch(() => null)));
              for (let i = 0; i < pageDatas.length; i++) {
                const data = pageDatas[i];
                pagesScanned++;
                const rawItems = data?.data?.items || [];
                if (!rawItems.length) { st.latestDone = true; break; } // hết trang -> dừng, bỏ qua các trang sau trong đợt
                st.nextPage = pageNums[i] + 1;
                // LƯU Ý: KHÔNG lọc sơ bộ theo năm ở đây nữa. Field "year" ở API
                // danh sách "mới cập nhật" đôi khi sai/lệch so với năm thật ở API
                // chi tiết (VD: phim ghi năm 2026 trên trang chi tiết nhưng danh
                // sách trả về năm khác/rỗng) — lọc sớm bằng field này có thể loại
                // nhầm phim ĐỦ điều kiện trước khi kịp kiểm tra kỹ ở
                // _movieMatchesFilter (dùng dữ liệu chi tiết đáng tin hơn).
                let items = rawItems.filter((it) => it.slug && !st.seenSlugs.has(it.slug) && !existingSlugs.has(it.slug) && !_isDupFilmItem(it, libKeys, false));
                items.forEach((it) => { st.seenSlugs.add(it.slug); it._freshOrder = st.orderSeq++; });
                candidateBatch.push(...items);
              }
            }

            // --- Nguồn 2: KKPhim — quét thêm để không bỏ sót phim chỉ có bên
            // KKPhim (trước đây bộ lọc chỉ quét NguonC nên phim kiểu này chỉ
            // tìm thấy qua ô tìm kiếm, không hiện khi lọc quốc gia/năm...). ---
            if (!st.kkDone) {
              const kkChunkSize = Math.min(HOT_PAGE_CHUNK, HOT_PAGES_PER_CLICK - pagesScanned);
              const kkPageNums = Array.from({ length: kkChunkSize }, (_, i) => st.nextPageKK + i);
              const kkPageDatas = await Promise.all(kkPageNums.map((p) => KKPhimAPI.latest(p).catch(() => null)));
              for (let i = 0; i < kkPageDatas.length; i++) {
                const data = kkPageDatas[i];
                pagesScanned++;
                const rawItems = data?.data?.items || [];
                if (!rawItems.length) { st.kkDone = true; break; } // hết trang KKPhim -> dừng nguồn này
                st.nextPageKK = kkPageNums[i] + 1;
                // Tương tự nguồn 1: không lọc sơ bộ theo năm bằng field ở danh
                // sách (kém tin cậy), để _movieMatchesFilter kiểm tra bằng dữ
                // liệu chi tiết cho chắc.
                let items = rawItems.filter((it) => it.slug && !st.seenSlugs.has(it.slug) && !existingSlugs.has(it.slug) && !_isDupFilmItem(it, libKeys, false));
                items.forEach((it) => { st.seenSlugs.add(it.slug); it._freshOrder = st.orderSeq++; }); // _src="kk" đã có sẵn từ KKPhimAPI.latest
                candidateBatch.push(...items);
              }
            }

            if (!candidateBatch.length) continue;
            st.stats.scanned += candidateBatch.length;
            const checks = await Promise.all(
              candidateBatch.map((it) => _movieMatchesFilter(it.slug, f, st.stats, it._src, it).then((ok) => ({ it, ok })).catch(() => ({ it, ok: false })))
            );
            for (const { it, ok } of checks) if (ok && !_isDupFilmItem(it, st.filmKeys, true)) newItems.push(it);
          }

          // Giai đoạn 2: hết cả 2 nguồn "mới cập nhật" mà vẫn thiếu -> tìm theo
          // từ khóa quốc gia trên NguonC (nguồn dự phòng, xin số lượng tăng dần mỗi lượt).
          if (newItems.length < HOT_BATCH_TARGET && st.latestDone && st.kkDone && !st.searchDone) {
            const keyword = COUNTRY_SEARCH_KEYWORD[f.country] || "phim mới";
            let data;
            try { data = await MovieAPI.search(keyword, st.searchLimit); }
            catch (e) { data = null; }
            const rawItems = data?.data?.items || [];
            const candidates = rawItems.filter((it) => it.slug && !st.seenSlugs.has(it.slug) && !existingSlugs.has(it.slug) && !_isDupFilmItem(it, libKeys, false));
            // Kết quả tìm kiếm theo từ khóa (dự phòng) không đảm bảo mới -> cũ như
            // trang "mới cập nhật", nên luôn xếp SAU toàn bộ phim đã quét từ đó
            // (cộng thêm 1 triệu để chắc chắn không lẫn vào giữa danh sách chính).
            candidates.forEach((it, idx) => { st.seenSlugs.add(it.slug); it._freshOrder = 1000000 + st.orderSeq++ + idx; });
            if (!rawItems.length || rawItems.length < st.searchLimit) {
              // Nguồn tìm kiếm không trả thêm gì mới -> coi như đã quét hết
              st.searchDone = true;
            } else {
              st.searchLimit += 40; // lượt "tải thêm" kế tiếp xin nhiều hơn
            }
            if (candidates.length) {
              st.stats.scanned += candidates.length;
              const checks = await Promise.all(
                candidates.map((it) => _movieMatchesFilter(it.slug, f, st.stats, it._src, it).then((ok) => ({ it, ok })).catch(() => ({ it, ok: false })))
              );
              for (const { it, ok } of checks) if (ok && !_isDupFilmItem(it, st.filmKeys, true)) newItems.push(it);
            }
          }

          ADMIN_HOT_CACHE = ADMIN_HOT_CACHE.concat(newItems)
            .sort((a, b) => {
              // 1) Phim ĐANG CHIẾU lên đầu trước tiên.
              const ab = a._isAiring ? 1 : 0, bb = b._isAiring ? 1 : 0;
              if (ab !== bb) return bb - ab;
              // 2) Cùng trạng thái thì phim năm mới hơn lên trước.
              const yb = parseInt(b.year) || 0, ya = parseInt(a.year) || 0;
              if (yb !== ya) return yb - ya;
              // 3) Cùng năm thì giữ đúng thứ tự "mới cập nhật" đã quét được.
              return (a._freshOrder ?? 0) - (b._freshOrder ?? 0);
            });
          if (loading) loading.style.display = "none";

          if (!ADMIN_HOT_CACHE.length) {
            const exhausted = st.latestDone && st.kkDone && st.searchDone;
            const detail = _describeHotStats(st.stats);
            list.innerHTML = `<div style="color:var(--muted);font-size:12px;text-align:center;padding:16px;">Không có phim nào khớp bộ lọc đã chọn${exhausted ? " (đã quét hết nguồn)" : ""}.${detail ? "<br><span style='font-size:10.5px;opacity:0.8;'>" + detail + "</span>" : ""} <span style="cursor:pointer;color:var(--accent);" onclick="${exhausted ? "_loadPlainHotList()" : "_loadMoreFilteredHot()"}">${exhausted ? "Xóa lọc, xem lại tất cả" : "Quét thêm"}</span></div>`;
            _removeHotLoadMoreBtn();
            return;
          }

          renderAdminHotList(ADMIN_HOT_CACHE, "");
          _renderHotLoadMoreBtn();
        } catch (e) {
          if (loading) loading.style.display = "none";
          const wrap = document.getElementById("admin-hot-loadmore-wrap");
          if (wrap) wrap.innerHTML = '<div style="text-align:center;padding:10px;color:var(--muted);font-size:11.5px;">❌ Lỗi tải thêm dữ liệu. <span style="cursor:pointer;color:var(--accent);" onclick="_loadMoreFilteredHot()">Thử lại</span></div>';
        }
      }

const SB_COMMENTS_TABLE = "comments";

const SB_EPNOTIFS_TABLE = "ep_notifs";

function timeAgo(dateStr){
        if(!dateStr) return "";
        const diff = Math.floor((Date.now() - new Date(dateStr)) / 1000);
        if(diff < 60) return "vừa xong";
        if(diff < 3600) return Math.floor(diff/60) + " phút trước";
        if(diff < 86400) return Math.floor(diff/3600) + " giờ trước";
        if(diff < 2592000) return Math.floor(diff/86400) + " ngày trước";
        if(diff < 31536000) return Math.floor(diff/2592000) + " tháng trước";
        return Math.floor(diff/31536000) + " năm trước";
      }

(function() {
        const inputs = document.querySelectorAll ? null : [];
        // Detect keyboard open/close trên mobile
        let lastHeight = window.innerHeight;
        function onResize() {
          const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
          if (h < lastHeight - 100) {
            document.body.classList.add('keyboard-open');
          } else {
            document.body.classList.remove('keyboard-open');
          }
          lastHeight = h;
        }
        if (window.visualViewport) {
          window.visualViewport.addEventListener('resize', onResize);
        } else {
          window.addEventListener('resize', onResize);
        }
        // Khi focus vào input trong page-upload, scroll nhẹ để input không bị header che
        document.addEventListener('focusin', function(e) {
          const el = e.target;
          if (!el || !['INPUT','TEXTAREA','SELECT'].includes(el.tagName)) return;
          const page = document.getElementById('page-upload');
          if (!page || page.style.display === 'none') return;
          setTimeout(function() {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }, 350);
        }, true);
      })();

/* ===== KHỞI ĐỘNG TRANG QUẢN LÍ (không cần đăng nhập) ===== */
function hideLoadingScreen() {
  const ls = document.getElementById("loading-screen");
  if (ls) {
    ls.style.pointerEvents = "none";
    ls.classList.add("hide");
    setTimeout(() => ls.remove(), 700);
  }
}

// Làm mới danh sách phim đã thêm + thông báo (dùng sau khi import / thêm phim)
function showUpload() {
  renderManageList();
  loadAdminNotifs();
}


/* ===== ADMIN SHELL v2: ĐIỀU HƯỚNG + CÁC TRANG MỚI (dựa trên chức năng của bản cũ) ===== */
const ADM_PAGES = {
  dashboard: ["📊", "Tổng quan", ""],
  movies: ["📋", "Danh Sách Phim", ""],
  "movies-hero": ["🖼️", "Hero / Banner", "Chọn và sắp xếp phim hiển thị ở banner trang chủ."],
  "movies-stats": ["📈", "Thống Kê", "Phân bố phim theo năm, loại, trạng thái và phụ đề."],
  "movies-notifs": ["🔔", "Thông Báo", "Tập mới và bình luận từ người xem."],
  genres: ["🏷️", "Thể Loại", "Quản lý thể loại phim và xem số phim theo từng thể loại."],
  countries: ["🌍", "Quốc Gia", "Quản lý quốc gia và xem số phim theo từng quốc gia."],
  quality: ["✨", "Chất Lượng", "Đặt badge 4K / HD hiển thị trên thẻ phim."],
  episodes: ["📺", "Tập Phim", "Phim bộ đang chiếu và tổng số tập cần kiểm tra."],
  servers: ["🖥️", "Nguồn Server", "Quản lý máy chủ và kiểm tra độ phủ link SV1 / SV2 / SV3."],
  system: ["🛠️", "Công cụ", "Sao lưu dữ liệu và bảo trì."]
};
let ADM_OPEN = ["dashboard"], ADM_CUR = "dashboard", ADM_QF = "";
const _ad = (id) => document.getElementById(id);
const _esc = (s) => escHtml(String(s ?? ""));
const _gl = (k) => GENRE_MAP[k] || k;
const _cl = (c) => { const op = [...(_ad("u-country")?.options || [])].find((x) => x.value === c); return op ? op.textContent : (c || ""); };
const _genres = (m) => String(m.genre || "").split(",").map((s) => s.trim()).filter(Boolean);
const _isSeries = (m) => m.type === "series";
const _isDoneM = (m) => m.epStatus === "Hoàn thành";
const _badTotal = (m) => _isSeries(m) && (m.totalEp || 0) < (m.currentEp || _extractEpNum(m.ep) || 0);
const _findM = (id) => MOVIES.find((x) => String(x.id) === String(id));

function _row(m, tag) {
  const img = m.poster ? `<img src="${_esc(m.poster)}" loading="lazy" onerror="this.style.visibility='hidden'">` : `<div class="mr-ph">🎬</div>`;
  return `<div class="mini-row" onclick="admEdit('${m.id}')">${img}<div style="min-width:0"><div class="mr-t">${_esc(m.title)}</div><div class="mr-s">${_esc([m.year, m.ep, _cl(m.country)].filter(Boolean).join(" · "))}</div></div>${tag || ""}<span class="mr-go">›</span></div>`;
}
function _count(list, keysOf) {
  const mp = {};
  list.forEach((m) => { const ks = keysOf(m); (ks.length ? ks : [""]).forEach((k) => (mp[k] = (mp[k] || 0) + 1)); });
  return Object.entries(mp).sort((a, b) => b[1] - a[1]);
}
function _bars(entries) {
  const top = entries.slice(0, 10), mx = (top[0] && top[0][1]) || 1;
  return top.length ? top.map(([l, n]) => `<div style="display:flex;align-items:center;gap:8px;margin-bottom:7px;font-size:12px"><span style="width:96px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${_esc(l || "Chưa rõ")}</span><div style="flex:1;height:7px;background:var(--surface);border-radius:4px;overflow:hidden"><div style="height:100%;width:${Math.max(3, (n / mx) * 100)}%;background:var(--accent)"></div></div><b style="width:36px;text-align:right">${n}</b></div>`).join("") : `<div class="empty-t">Chưa có dữ liệu.</div>`;
}
function _more(list, n) { return list.length > n ? `<div class="empty-t" style="padding:8px">… và ${list.length - n} phim khác</div>` : ""; }
function _groups(bd, list, keysOf, labelOf, none) {
  const mp = {};
  list.forEach((m) => { const ks = keysOf(m); (ks.length ? ks : [""]).forEach((k) => (mp[k] = mp[k] || []).push(m)); });
  _ad(bd).innerHTML = Object.entries(mp).sort((a, b) => b[1].length - a[1].length).map(([k, ms]) => `<details class="panel" style="padding:11px 14px;margin-bottom:8px"><summary style="cursor:pointer;font-weight:650;font-size:13.5px">${_esc(k ? labelOf(k) : none)} <span class="pill ${k ? "o" : "r"}">${ms.length}</span></summary><div class="mini-list" style="margin-top:10px">${ms.slice(0, 60).map((m) => _row(m)).join("")}${_more(ms, 60)}</div></details>`).join("") || `<div class="empty-t">Chưa có phim nào.</div>`;
}

/* --- Điều hướng --- */
function admToggleDrawer() { _ad("adm-side").classList.toggle("open"); _ad("adm-scrim").classList.toggle("show"); }
function admCloseDrawer() { _ad("adm-side").classList.remove("open"); _ad("adm-scrim").classList.remove("show"); }
function admEdit(id) { const m = _findM(id); if (m) openEditModal(m.id); }
function admTabs() {
  // Bỏ dải tab trùng với menu bên trái; giữ hàm để các chỗ gọi cũ không lỗi.
  const el = _ad("adm-tabs");
  if (el) el.remove();
}
function admShut(p) { ADM_OPEN = ADM_OPEN.filter((x) => x !== p); if (p === ADM_CUR) admGo(ADM_OPEN[ADM_OPEN.length - 1] || "dashboard"); else admTabs(); }
function admGo(p) {
  if (!ADM_PAGES[p]) return;
  if (!ADM_OPEN.includes(p)) ADM_OPEN.push(p);
  ADM_CUR = p;
  document.querySelectorAll(".adm-page").forEach((s) => s.classList.toggle("on", s.id === "pg-" + p));
  document.querySelectorAll(".adm-nav-item").forEach((b) => b.classList.toggle("on", b.dataset.page === p));
  const activeNav = document.querySelector('.adm-nav-item[data-page="' + p + '"]');
  const adv = activeNav && activeNav.closest(".adm-adv");
  if (adv) adv.open = true;
  const crumb = _ad("adm-crumb-current");
  if (crumb) crumb.textContent = ADM_PAGES[p][1];
  admTabs(); admCloseDrawer(); window.scrollTo(0, 0); admRefresh();
}
function admRefresh() { const f = ADM_HOOK[ADM_CUR]; if (f) { try { f(); } catch (e) { console.error(e); } } }
function admQF(v) { ADM_QF = v; admRefresh(); }
async function admSyncNow() {
  if (_syncRunning) { toast("⏳ Đang sync, vui lòng đợi xong đã..."); return; }
  const btn = _ad("adm-sync-btn"), st = _ad("adm-sync-status");
  if (btn) { btn.disabled = true; btn.textContent = "⏳ Đang sync..."; }
  if (st) st.textContent = "⏳ Đang chuẩn bị danh sách tập...";
  try { await batchAutoFillLinks(); }
  finally {
    if (btn) { btn.disabled = false; btn.textContent = "⚡ Sync tập mới"; }
    if (st) st.textContent = "Đã chạy xong — xem toast kết quả ở góc màn hình.";
  }
}
function admSync() { admSyncNow(); }

/* ===== BULK 6 EMBED: SV1/SV3 = embed, SV2 = M3U8 =====
   Chỉ điền vào ô đang trống + lưu slug đã verify. Không đụng link cũ, không đẩy thông báo. */
let _sixBulkRunning = false;
function _sixBulkLink(src, e) { return src === "kk" ? _kkEpLink(e) : ((e && e.link_embed) || ""); }

function _sixBulkNeed(m, src) {
  if (!m || !m.uploaded) return false;
  const field = src === "nc" ? "link" : src === "kk" ? "link2" : "link3";
  const dubField = src === "nc" ? "linkDub" : src === "kk" ? "link2Dub" : "link3Dub";
  const urlField = src === "nc" ? "embedUrl" : src === "kk" ? "embedUrl2" : "embedUrl3";
  const dubUrlField = src === "nc" ? "embedUrlDub" : src === "kk" ? "embedUrl2Dub" : "embedUrl3Dub";
  if (!_sourceSlugFor(m, src)) return true;
  if (m.type === "movie") return !m[urlField] || !m[dubUrlField];
  return (m.episodes || []).some((e) => e && (!e[field] || !e[dubField]));
}

async function _sixBulkResolve(m, src) {
  const api = src === "nc" ? MovieAPI : src === "kk" ? KKPhimAPI : VodPhimAPI;
  const names = [m.title, m.titleEn];
  const ctx = _filmCtx(m.country, m.titleEn); ctx.part = m.partNumber || 0;
  let found = await _pickVerifiedFilm(api, [], names, m.year, ctx, {
    slug: _sourceSlugFor(m, src) || (src === "nc" ? m.ophimSlug : ""), source: src, part: ctx.part,
  });
  if (!found) {
    for (const q of _searchQueriesFor([m.titleEn, m.title])) {
      const r = src === "nc" ? await api.search(q, 12) : await api.search(q);
      found = await _pickVerifiedFilm(api, r?.data?.items || [], names, m.year, ctx, { source: src, part: ctx.part });
      if (found) break;
    }
  }
  return found;
}

function _sixBulkFill(m, src, found) {
  if (!found || !found.detail) return { links: 0, slug: false };
  const d = found.detail, slug = found.pick && found.pick.slug;
  let slugAdded = false;
  if (slug && !_sourceSlugFor(m, src)) { _sourceSlugSet(m, src, slug); slugAdded = true; }
  if (src === "nc" && slug && !m.ophimSlug) m.ophimSlug = slug;
  const sd = pickVietsubServerData(d.episodes || [], _extractEpNum(d.movie && d.movie.episode_current));
  const sdDub = pickDubServerData(d.episodes || []);
  const field = src === "nc" ? "link" : src === "kk" ? "link2" : "link3";
  const dubField = src === "nc" ? "linkDub" : src === "kk" ? "link2Dub" : "link3Dub";
  const urlField = src === "nc" ? "embedUrl" : src === "kk" ? "embedUrl2" : "embedUrl3";
  const dubUrlField = src === "nc" ? "embedUrlDub" : src === "kk" ? "embedUrl2Dub" : "embedUrl3Dub";
  let links = 0;

  if (m.type === "movie") {
    const vs = sd[0], dub = sdDub[0];
    if (!m[urlField] && _sixBulkLink(src, vs)) { m[urlField] = _sixBulkLink(src, vs); links++; }
    if (!m[dubUrlField] && _sixBulkLink(src, dub)) { m[dubUrlField] = _sixBulkLink(src, dub); links++; }
    if (src === "nc" && !m.m3u8Url && vs && vs.link_m3u8) { m.m3u8Url = vs.link_m3u8; links++; }
  } else {
    const eps = Array.isArray(m.episodes) ? m.episodes : [], part = m.partNumber || 0;
    const keyOf = (e) => _epKey((e && e.name) || "", part);
    const by = {}, byDub = {};
    sd.forEach((e) => { const k = keyOf(e), l = _sixBulkLink(src, e); if (k && l && !by[k]) by[k] = l; });
    sdDub.forEach((e) => { const k = keyOf(e), l = _sixBulkLink(src, e); if (k && l && !byDub[k]) byDub[k] = l; });
    eps.forEach((e) => {
      if (!e) return;
      const k = keyOf(e);
      if (by[k] && !e[field]) { e[field] = by[k]; links++; }
      if (byDub[k] && !e[dubField]) { e[dubField] = byDub[k]; links++; }
    });
    const have = new Set(eps.map(keyOf).filter(Boolean));
    [sd, sdDub].forEach((list) => list.forEach((e) => {
      const nm = e.name || "", k = keyOf(e), l = _sixBulkLink(src, e);
      if (!nm || !k || have.has(k)) return;
      have.add(k);
      const row = { name: nm, link: "", link2: "", link3: "", linkDub: "", link2Dub: "", link3Dub: "" };
      if (l) { row[list === sd ? field : dubField] = l; links++; }
      eps.push(row);
    }));
    if (eps.every((x) => x && _extractEpNum(x.name) > 0)) eps.sort((a, b) => _extractEpNum(a.name) - _extractEpNum(b.name));
    m.episodes = eps;
    const m3 = Array.isArray(m.m3u8Episodes) ? m.m3u8Episodes : [];
    const haveM3 = new Set(m3.map(keyOf).filter(Boolean));
    eps.forEach((e) => { const k = keyOf(e); if (k && !haveM3.has(k)) { m3.push({ name: e.name, link: "" }); haveM3.add(k); } });
    m.m3u8Episodes = m3;
  }
  return { links, slug: slugAdded };
}

async function admBulkSyncSixEmbeds() {
  if (_sixBulkRunning) { toast("⏳ Bulk đang chạy, vui lòng đợi..."); return; }
  const btn = document.getElementById("np-six-bulk-btn"), st = document.getElementById("np-six-bulk-status");
  const targets = MOVIES.filter((m) => m.uploaded && _sixBulkNeed(m, "nc") || m.uploaded && _sixBulkNeed(m, "kk") || m.uploaded && _sixBulkNeed(m, "vp"));
  if (!targets.length) { toast("✅ Mọi phim đã đủ slug + 6 link, không cần bulk."); return; }
  if (!confirm(`Bulk 6 embed: quét ${targets.length}/${MOVIES.length} phim, chỉ điền ô trống và slug đã verify. Ghi Supabase. Tiếp tục?`)) return;
  _sixBulkRunning = true;
  if (btn) { btn.disabled = true; btn.textContent = "⏳ Đang bulk..."; }
  const log = []; window.NP_SIX_BULK_LOG = log;
  let cursor = 0, done = 0, filmsChanged = 0, linksAdded = 0, slugAdded = 0, failed = 0, notFound = 0;
  const setStatus = () => { if (st) st.textContent = `Đã xử lý ${done}/${targets.length} · đổi ${filmsChanged} phim · +${linksAdded} link · +${slugAdded} slug · không tìm thấy ${notFound} · lỗi ${failed}. Log: window.NP_SIX_BULK_LOG`; };
  setStatus();
  console.log("[6EMBED-BULK] Bắt đầu", targets.length, "phim");
  const worker = async () => {
    while (cursor < targets.length) {
      const m = targets[cursor++];
      const rec = { id: m.id, title: m.title, sources: [], links: 0, slug: 0, status: "" };
      try {
        for (const src of ["nc", "kk", "vp"]) {
          if (!_sixBulkNeed(m, src)) continue;
          const found = await _sixBulkResolve(m, src);
          if (!found) { rec.sources.push(src + ":không tìm thấy"); notFound++; continue; }
          const r = _sixBulkFill(m, src, found);
          rec.links += r.links; rec.slug += r.slug ? 1 : 0;
          if (r.links || r.slug) rec.sources.push(src + "(+" + r.links + " link" + (r.slug ? ", +slug" : "") + ")");
        }
        if (rec.links || rec.slug) {
          const ok = await updateMovieToDB(m.id, m);
          if (ok) { filmsChanged++; linksAdded += rec.links; slugAdded += rec.slug; rec.status = "đã lưu"; }
          else { failed++; rec.status = "lỗi lưu: " + (updateMovieToDB.lastError || "?"); }
        } else rec.status = "không có gì mới";
      } catch (e) { failed++; rec.status = "lỗi: " + (e && e.message || "?"); console.warn("[6EMBED-BULK]", m.title, e); }
      log.push(rec);
      if (log.length % 20 === 0) console.log("[6EMBED-BULK]", done + 1, "/", targets.length, rec);
      done++; if (done % 5 === 0) setStatus();
      await new Promise((res) => setTimeout(res, 180));
    }
  };
  try { await Promise.all([worker(), worker(), worker(), worker()]); }
  finally {
    _sixBulkRunning = false;
    if (btn) { btn.disabled = false; btn.textContent = "🚀 Bulk sync 6 embed"; }
    setStatus();
    const summary = { filmsChanged, linksAdded, slugAdded, failed, notFound, total: targets.length };
    console.log("[6EMBED-BULK] XONG", summary);
    toast(`✅ Bulk xong: đổi ${filmsChanged} phim, +${linksAdded} link, +${slugAdded} slug, lỗi ${failed}. Xem F12 / window.NP_SIX_BULK_LOG.`);
    return summary;
  }
}

/* --- SV2: đổi link player KK thành URL .m3u8 thật (giữ nguyên link SV1/SV3) --- */
function _kkNormalizeOne(m) {
  let n = 0;
  const conv = (v) => _kkEpLink({ link_embed: v, link_m3u8: v });
  if (m.type === "movie") {
    const v = conv(m.embedUrl2); if (v && v !== m.embedUrl2) { m.embedUrl2 = v; n++; }
    const d = conv(m.embedUrl2Dub); if (d && d !== m.embedUrl2Dub) { m.embedUrl2Dub = d; n++; }
  } else {
    (m.episodes || []).forEach((e) => {
      if (!e) return;
      const v = conv(e.link2); if (v && v !== e.link2) { e.link2 = v; n++; }
      const d = conv(e.link2Dub); if (d && d !== e.link2Dub) { e.link2Dub = d; n++; }
    });
  }
  return n;
}

async function admNormalizeSv2Links() {
  if (_sixBulkRunning) { toast("⏳ Bulk đang chạy, đợi xong rồi bấm nút này."); return; }
  const st = document.getElementById("np-six-bulk-status");
  const targets = MOVIES.filter((m) => m.uploaded && _kkNormalizeOne(m) > 0);
  if (!targets.length) { toast("✅ SV2 đã là link M3U8 hết rồi."); return; }
  // Đếm lại bằng bản gốc (hàm trên đã sửa in-memory; m=vẫn giữ số đếm trong closure -> không đổi nữa)
  let saved = 0, failed = 0;
  for (let i = 0; i < targets.length; i++) {
    const m = targets[i];
    if (!(await updateMovieToDB(m.id, m))) failed++;
    else saved++;
    if (st) st.textContent = `SV2 M3U8: ${i + 1}/${targets.length} · lưu ${saved} · lỗi ${failed}`;
    if (i % 10 === 0) await new Promise((r) => setTimeout(r, 30));
  }
  console.log("[SV2-M3U8] XONG", { saved, failed, total: targets.length });
  toast(`✅ Đổi SV2 sang M3U8: ${saved} phim, lỗi ${failed}.`);
  return { saved, failed, total: targets.length };
}

/* --- Nội dung từng trang (tái sử dụng khối & hàm của bản cũ) --- */
const ADM_HOOK = {
  dashboard: () => renderDashboard(),
  movies: () => { _ad("normal-films-panel").before(_ad("manage-search-box")); switchFilmTab("normal"); if (_ad("bd-list")) lsInit(); },
  "movies-hero": () => { _ad("bd-movies-hero").append(_ad("hero-films-panel")); switchFilmTab("hero"); },
  "movies-notifs": () => { const c = _ad("notif-panel-ep").closest(".side-card"); c.style.marginTop = "0"; _ad("bd-movies-notifs").append(c); loadAdminNotifs(); },
  "movies-stats": () => {
    const L = MOVIES;
    _ad("bd-movies-stats").innerHTML = `<div class="dash-cols"><div class="panel"><h3>📅 Theo năm</h3><div class="p-sub">10 năm có nhiều phim nhất.</div>${_bars(_count(L, (m) => [String(m.year || "")]))}</div><div class="panel"><h3>🎞️ Theo loại</h3><div class="p-sub">Phim bộ và phim lẻ.</div>${_bars(_count(L, (m) => [_isSeries(m) ? "Phim bộ" : "Phim lẻ"]))}</div></div><div class="dash-cols"><div class="panel"><h3>⏳ Trạng thái phim bộ</h3><div class="p-sub">Đang chiếu và hoàn thành.</div>${_bars(_count(L.filter(_isSeries), (m) => [_isDoneM(m) ? "Hoàn thành" : "Đang chiếu"]))}</div><div class="panel"><h3>💬 Phụ đề</h3><div class="p-sub">Vietsub, thuyết minh...</div>${_bars(_count(L, (m) => [m.sub || "Khác"]))}</div></div>`;
  },
  apicfg: () => apiCfgInit(),
  genres: () => { _groups("bd-genres", MOVIES, _genres, _gl, "Chưa có thể loại"); _txInline("bd-genres", "category", TX_TYPES.category[0]); },
  countries: () => { _groups("bd-countries", MOVIES, (m) => (m.country ? [m.country] : []), _cl, "Chưa có quốc gia"); _txInline("bd-countries", "country", TX_TYPES.country[0]); },
  quality: () => {
    const L = MOVIES, c = (q) => L.filter((m) => (m.quality || "") === q).length, list = L.filter((m) => (m.quality || "") === ADM_QF);
    _ad("bd-quality").innerHTML = `<div class="hint">Để trống thì web tự suy theo loại (mặc định HD). Nếu lưu báo thiếu cột, chạy SQL: <code>ALTER TABLE movies ADD COLUMN quality text;</code></div><div class="crud-bar">${[["", "Chưa có"], ["4K", "4K"], ["HD", "HD"]].map(([v, l]) => `<button class="${ADM_QF === v ? "btn-a" : "btn-g"}" onclick="admQF('${v}')">${l} (${c(v)})</button>`).join("")}<button class="btn-s" style="margin-left:auto" onclick="scanSV3Quality().finally(admRefresh)">🔍 Quét chất lượng phim chưa có</button></div><div class="panel tbl-wrap"><table class="tbl"><thead><tr><th>Phim</th><th>Năm</th><th>Chất lượng</th></tr></thead><tbody>${list.slice(0, 100).map((m) => `<tr><td><a href="#" onclick="admEdit('${m.id}');return false">${_esc(m.title)}</a></td><td class="td-code">${_esc(m.year)}</td><td><select class="form-input" style="width:auto;padding:5px 8px" onchange="admSetQ('${m.id}',this.value)">${["", "4K", "HD"].map((v) => `<option value="${v}"${v === (m.quality || "") ? " selected" : ""}>${v || "Tự động"}</option>`).join("")}</select></td></tr>`).join("") || `<tr><td colspan="3" class="empty-t">Không có phim nào ở mục này.</td></tr>`}</tbody></table>${_more(list, 100)}</div>`;
  },
  episodes: () => {
    const S = MOVIES.filter((m) => _isSeries(m) && !_isDoneM(m)), bad = S.filter(_badTotal);
    _ad("bd-episodes").innerHTML = `<div class="hint">Chỉ báo lỗi khi tổng tập nhỏ hơn số tập hiện tại (tổng tập trống mà đã có tập) — phim đã đủ tập như 40/40 thì coi là bình thường. "Sửa tổng tập" lấy số thật từ KKPhim / VodPhim và chỉ ghi khi lớn hơn số cũ.</div><div class="crud-bar"><button class="btn-a" onclick="admFixAll()">🎞️ Sửa tổng tập hàng loạt (${bad.length})</button><button class="btn-g" onclick="admSync()">🔄 Đồng bộ link tập</button></div><div class="panel tbl-wrap"><table class="tbl"><thead><tr><th>Phim</th><th>Tập hiện tại</th><th>Tổng tập</th><th></th></tr></thead><tbody>${S.slice(0, 150).map((m) => { const b = _badTotal(m); return `<tr><td><a href="#" onclick="admEdit('${m.id}');return false">${_esc(m.title)}</a></td><td class="td-code">${m.currentEp || _extractEpNum(m.ep) || "–"}</td><td class="td-code">${m.totalEp || "–"} ${b ? '<span class="pill r">sai?</span>' : ""}</td><td class="td-act">${b ? `<button class="btn-s" onclick="admFix('${m.id}')">Sửa tổng tập</button>` : ""}</td></tr>`; }).join("") || `<tr><td colspan="4" class="empty-t">Không có phim bộ đang chiếu.</td></tr>`}</tbody></table>${_more(S, 150)}</div>`;
  },
  servers: () => {
    const L = MOVIES, S = [["SV1", (m) => m.embedUrl || m.videoSource], ["SV2", (m) => m.embedUrl2], ["SV3", (m) => m.embedUrl3]];
    _ad("bd-servers").innerHTML = `<div class="kpi-grid">${S.map(([n, f]) => { const k = L.filter(f).length; return `<div class="kpi"><div class="kpi-n ${k === L.length ? "g" : ""}">${k}<span style="font-size:13px;color:var(--muted)"> / ${L.length}</span></div><div class="kpi-l">${n} đã có link</div></div>`; }).join("")}</div><div class="crud-bar"><button class="btn-a" onclick="admSync()">🔄 Tự động điền link thiếu</button></div>${S.map(([n, f]) => { const miss = L.filter((m) => !f(m)); return `<details class="panel" style="padding:11px 14px;margin-bottom:8px"><summary style="cursor:pointer;font-weight:650;font-size:13.5px">Thiếu ${n} <span class="pill ${miss.length ? "r" : "g"}">${miss.length}</span></summary><div class="mini-list" style="margin-top:10px">${miss.slice(0, 60).map((m) => _row(m)).join("") || '<div class="empty-t">Đủ link ✔</div>'}${_more(miss, 60)}</div></details>`; }).join("")}`;
    _txInline("bd-servers", "server", TX_TYPES.server[0]);
  },
  system: () => {
    const missDur = MOVIES.filter((m) => !/\d/.test(String((m.extra || {}).duration || ""))).length;
    const missScore = MOVIES.filter((m) => { const e = m.extra || {}; return (e.tmdbId || e.imdbId) && (!e.tmdbScore || !e.imdbScore); }).length;
    _ad("bd-system").innerHTML = `<div class="panel"><h3>💾 Sao lưu</h3><div class="p-sub">Tải về ${MOVIES.length} phim (kèm danh sách tập) dạng JSON.</div><button class="btn-a" onclick="admBackup()">⬇️ Tải bản sao lưu</button></div><div class="panel"><h3>⚡ Sync Tập Mới</h3><div class="p-sub">Quét các phim bộ đang chiếu, lấy tập mới từ SV1 / SV2 / SV3 và đẩy thông báo.</div><div class="crud-bar"><button class="btn-a" id="adm-sync-btn" onclick="admSyncNow()">⚡ Sync tập mới</button></div><div class="ed-sub" id="adm-sync-status" style="margin-top:8px">Chạy ngay tại trang Công cụ, không chuyển về Danh Sách Phim.</div></div><div class="panel"><h3>🆔 TMDB / IMDb</h3><div class="p-sub">Chạy lại toàn bộ TMDB ID / điểm và IMDb ID / điểm: KKPhim → NguonC → VodPhim, sau đó thử OMDb và TMDB (nếu đã lưu key). Chỉ ghi khi có giá trị mới, không xóa giá trị cũ.</div><div class="crud-bar"><button class="btn-a" id="adm-rating-btn" onclick="admFillRatings()">🆔 Chạy lại TMDB/IMDb (${MOVIES.length})</button><button class="btn-a" id="adm-score-btn" onclick="admFillMissingScores()">⭐ Lấp điểm còn thiếu (${missScore})</button></div><div class="ed-sub" id="adm-rating-status" style="margin-top:8px">Sẽ bỏ qua phim API không có dữ liệu trùng tên.</div><div class="ed-sub" id="adm-score-status" style="margin-top:4px">Chỉ điền ô điểm đang trống, giữ nguyên ID và điểm đã có.</div></div><div class="panel"><h3>⏱️ Thời lượng</h3><div class="p-sub">Tự lấy số phút lần lượt từ KKPhim → NguonC → VodPhim cho các phim đang trống, lưu dạng “N phút” để web hiển thị thẳng không cần fallback.</div><div class="crud-bar"><button class="btn-a" id="adm-dur-btn" onclick="admFillDurations()"${missDur ? "" : " disabled"}>⏱️ Điền thời lượng còn thiếu (${missDur})</button></div><div class="ed-sub" id="adm-dur-status" style="margin-top:8px">Chỉ ghi vào phim chưa có thời lượng; phim đã có giá trị giữ nguyên.</div></div><div class="panel"><h3>🚀 Bulk sync 6 embed</h3><div class="p-sub">SV1 (NguonC) + SV3 (VodPhim): 2 link embed; SV2 (KKPhim): 2 link M3U8. Chỉ điền ô đang trống và lưu slug đã verify; không ghi đè link cũ, không đẩy thông báo. Backup tại <code>admin-6embed-before-bulk</code>.</div><div class="crud-bar"><button class="btn-a" id="np-six-bulk-btn" onclick="admBulkSyncSixEmbeds()">🚀 Bulk sync 6 embed</button><button class="btn-g" onclick="admNormalizeSv2Links()">🧹 Đổi SV2 sang M3U8</button></div><div class="ed-sub" id="np-six-bulk-status" style="margin-top:8px">Log chi tiết hiện trong F12 và <code>window.NP_SIX_BULK_LOG</code>.</div></div><div class="panel"><h3>🔍 Kiểm tra liên kết 3 nguồn (6 embed)</h3><div class="p-sub">Mỗi nguồn có 2 embed: Vietsub + Thuyết minh. So khớp tên gốc + năm + quốc gia + phần phim (không lấy nhầm phần khác), có slug riêng từng nguồn. Bấm “Thử lại” chỉ điền vào nguồn đang thiếu, giữ nguyên link các nguồn khác.</div><div class="crud-bar"><button class="btn-a" onclick="admAuditLinks()">🔍 Chạy kiểm tra</button><button class="btn-g" onclick="admClearMiss()">🧹 Xóa cache âm VodPhim</button></div><div class="ed-sub" id="bd-link-audit-status" style="margin-top:8px">Chưa chạy — bấm “Chạy kiểm tra” để xem danh sách phim thiếu/lệch link.</div><div id="bd-link-audit" style="margin-top:10px"></div></div><div class="panel"><h3>🔄 Bảo trì</h3><div class="p-sub">Tải lại dữ liệu, xóa bộ nhớ đệm dò VodPhim (lưu vài giờ) hoặc kiểm tra cột chất lượng.</div><div class="crud-bar"><button class="btn-g" onclick="renderDashboard(true).then(admRefresh).then(()=>toast('✅ Đã tải lại dữ liệu'))">Tải lại từ Supabase</button><button class="btn-g" onclick="admClearMiss()">Xóa đệm VodPhim</button><button class="btn-g" onclick="admCheckQ()">Kiểm tra cột quality</button></div></div>`;
  }
};

async function admSetQ(id, v) {
  const m = _findM(id); if (!m) return;
  const old = m.quality; m.quality = v;
  const ok = await updateMovieToDB(m.id, m);
  if (!ok) m.quality = old;
  toast(ok ? "✅ Đã lưu chất lượng: " + (v || "Tự động") : "❌ Lưu thất bại" + (updateMovieToDB.lastError ? ": " + updateMovieToDB.lastError : ""));
  admRefresh();
}
async function admFix(id) {
  const m = _findM(id); if (!m) return;
  const t = await autoFixTotalEp(m);
  toast(t ? "🎞️ Đã sửa tổng tập: " + t : "ℹ️ Nguồn không có tổng tập lớn hơn — giữ nguyên");
  admRefresh();
}
async function admFixAll() {
  const L = MOVIES.filter(_badTotal);
  if (!L.length) { toast("✅ Không có phim cần sửa"); return; }
  let n = 0;
  for (let i = 0; i < L.length; i++) {
    toast(`⏳ Đang kiểm tra ${i + 1}/${L.length}...`);
    if (await autoFixTotalEp(L[i]).catch(() => 0)) n++;
    await new Promise((r) => setTimeout(r, 150));
  }
  toast(`✅ Đã sửa ${n}/${L.length} phim`);
  admRefresh();
}
async function admBackup() {
  toast("⏳ Đang gom dữ liệu...");
  try { await ensureAllEpisodes(); } catch (e) {}
  const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), count: MOVIES.length, movies: MOVIES }, null, 1)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "nhotphim-backup-" + new Date().toISOString().slice(0, 10) + ".json";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast("✅ Đã tạo bản sao lưu");
}
function admClearMiss() { try { localStorage.removeItem(_VP_MISS_KEY); } catch (e) {} toast("🧹 Đã xóa bộ nhớ đệm VodPhim"); }

/* ===== KIỂM TRA / SỬA TỪNG NGUỒN (Công cụ) ===== */
function _epLinkCounts(m) {
  const eps = Array.isArray(m.episodes) ? m.episodes : [];
  return {
    n: eps.length,
    s1: eps.filter((e) => e && e.link).length,
    s2: eps.filter((e) => e && e.link2).length,
    s3: eps.filter((e) => e && e.link3).length,
    d1: eps.filter((e) => e && e.linkDub).length,
    d2: eps.filter((e) => e && e.link2Dub).length,
    d3: eps.filter((e) => e && e.link3Dub).length,
  };
}

function admAuditLinks() {
  const el = _ad("bd-link-audit"); if (!el) return;
  const S = MOVIES.filter(_isSeries);
  const groups = [
    ["Thiếu SV1 · NguonC", S.filter((m) => !_epLinkCounts(m).s1), "nc"],
    ["Thiếu SV2 · KKPhim", S.filter((m) => !_epLinkCounts(m).s2), "kk"],
    ["Thiếu SV3 · VodPhim", S.filter((m) => !_epLinkCounts(m).s3), "vp"],
    ["Thiếu thuyết minh NC", S.filter((m) => !_epLinkCounts(m).d1), "nc"],
    ["Thiếu thuyết minh KK", S.filter((m) => !_epLinkCounts(m).d2), "kk"],
    ["Thiếu thuyết minh VP", S.filter((m) => !_epLinkCounts(m).d3), "vp"],
    ["Lệch số tập SV2/SV3", S.filter((m) => { const c = _epLinkCounts(m); return c.s2 && c.s3 && c.s2 !== c.s3; })],
    ["Không có slug NguonC", S.filter((m) => !_sourceSlugFor(m, "nc")), "nc"],
    ["Không có slug KKPhim", S.filter((m) => !_sourceSlugFor(m, "kk")), "kk"],
    ["Không có slug VodPhim", S.filter((m) => !_sourceSlugFor(m, "vp")), "vp"],
    ["Đang bị cache âm VodPhim", S.filter((m) => _vpMissIsRecent(m.id))],
    ["Tổng tập sai", S.filter(_badTotal)],
  ];
  const kpi = groups.map(([name, list]) =>
    `<div class="kpi"><div class="kpi-n ${list.length ? "r" : "g"}">${list.length}</div><div class="kpi-l">${_esc(name)}</div></div>`).join("");
  const details = groups.map(([name, list, src]) => {
    const rows = list.slice(0, 80).map((m) => {
      const c = _epLinkCounts(m);
      return `<div class="mini-row" style="display:flex;gap:8px;align-items:center;padding:4px 0;border-bottom:1px solid var(--border)">` +
        `<a href="#" onclick="admEdit('${m.id}');return false" style="flex:1">${_esc(m.title)}</a>` +
        `<span class="td-code">VS ${c.s1}/${c.s2}/${c.s3} · TM ${c.d1}/${c.d2}/${c.d3} (${c.n})</span>` +
        (src ? `<button class="btn-s" onclick="admRetrySource('${m.id}','${src}')">Thử lại ${src.toUpperCase()}</button>` : "") +
        `</div>`;
    }).join("") || '<div class="empty-t">Đủ ✔</div>';
    return `<details class="panel" style="padding:11px 14px;margin-bottom:8px"><summary style="cursor:pointer;font-weight:650;font-size:13.5px">${_esc(name)} <span class="pill ${list.length ? "r" : "g"}">${list.length}</span></summary><div style="margin-top:10px">${rows}${list.length > 80 ? `<div class="ed-sub">… và ${list.length - 80} phim khác</div>` : ""}</div></details>`;
  }).join("");
  el.innerHTML = `<div class="kpi-grid">${kpi}</div><div style="margin-top:10px">${details}</div>`;
  const st = _ad("bd-link-audit-status"); if (st && !st.textContent) st.textContent = "Chỉ đọc — bấm “Thử lại” để sửa từng phim (không đụng link nguồn khác).";
}

async function _repairOneSource(m, src) {
  const api = src === "nc" ? MovieAPI : src === "kk" ? KKPhimAPI : VodPhimAPI;
  const names = [m.title, m.titleEn];
  const ctx = _filmCtx(m.country, m.titleEn); ctx.part = m.partNumber || 0;
  let d = null;
  const viaSlug = await _pickVerifiedFilm(api, [], names, m.year, ctx, {
    slug: _sourceSlugFor(m, src), source: src, part: ctx.part,
  });
  if (viaSlug) d = viaSlug.detail;
  if (!d) {
    for (const q of _searchQueriesFor([m.titleEn, m.title])) {
      const r = src === "nc" ? await api.search(q, 12) : await api.search(q);
      const found = await _pickVerifiedFilm(api, r?.data?.items || [], names, m.year, ctx, {
        source: src, part: ctx.part,
      });
      if (found) { d = found.detail; _sourceSlugSet(m, src, found.pick.slug); break; }
    }
  }
  if (!d) return 0;
  if (!_sourceSlugFor(m, src) && viaSlug) _sourceSlugSet(m, src, viaSlug.pick.slug);
  const sd = pickVietsubServerData(d.episodes || [], _extractEpNum(d.movie.episode_current));
  const sdDub = pickDubServerData(d.episodes || []);
  const field = src === "nc" ? "link" : src === "kk" ? "link2" : "link3";
  const dubField = src === "nc" ? "linkDub" : src === "kk" ? "link2Dub" : "link3Dub";
  const urlField = src === "nc" ? "embedUrl" : src === "kk" ? "embedUrl2" : "embedUrl3";
  const dubUrlField = src === "nc" ? "embedUrlDub" : src === "kk" ? "embedUrl2Dub" : "embedUrl3Dub";
  const epLinkOf = (e) => src === "kk" ? _kkEpLink(e) : ((e && e.link_embed) || "");
  const part = ctx.part;
  let n = 0;
  if (m.type === "movie") {
    const link = epLinkOf(sd[0]);
    if (link && !m[urlField]) { m[urlField] = link; n++; }
    const dub = epLinkOf(sdDub[0]);
    if (dub && !m[dubUrlField]) { m[dubUrlField] = dub; n++; }
  } else {
    const eps = Array.isArray(m.episodes) ? m.episodes : [];
    const byKey = {}, byKeyDub = {};
    sd.forEach((e) => { const k = _epKey(e.name || "", part); const l = epLinkOf(e); if (l && !byKey[k]) byKey[k] = l; });
    sdDub.forEach((e) => { const k = _epKey(e.name || "", part); const l = epLinkOf(e); if (l && !byKeyDub[k]) byKeyDub[k] = l; });
    eps.forEach((e) => {
      if (!e) return;
      const k = _epKey(e.name || "", part);
      if (byKey[k] && !e[field]) { e[field] = byKey[k]; n++; }
      if (byKeyDub[k] && !e[dubField]) { e[dubField] = byKeyDub[k]; n++; }
    });
    [sd, sdDub].forEach((list) => list.forEach((e) => {
      const nm = e.name || "";
      if (eps.some((x) => x && _epKey(x.name || "", part) === _epKey(nm, part))) return;
      const row = { name: nm, link: "", link2: "", link3: "", linkDub: "", link2Dub: "", link3Dub: "" };
      const l = epLinkOf(e);
      if (l) { row[list === sd ? field : dubField] = l; n++; }
      eps.push(row);
    }));
    if (eps.every((x) => _extractEpNum(x.name) > 0)) eps.sort((a, b) => _extractEpNum(a.name) - _extractEpNum(b.name));
    m.episodes = eps;
  }
  if (src === "vp") _vpMissClear(m.id);
  if (n && !(await updateMovieToDB(m.id, m))) throw new Error(updateMovieToDB.lastError || "lưu Supabase lỗi");
  return n;
}

async function admRetrySource(id, src) {
  const m = _findM(id); if (!m) return;
  const st = _ad("bd-link-audit-status");
  if (st) st.textContent = `⏳ Đang thử ${src} cho “${m.title}”...`;
  try {
    if (m._epLoaded === false) await ensureEpisodes(m);
    const n = await _repairOneSource(m, src);
    if (st) st.textContent = n ? `✅ ${m.title}: đã điền ${n} link từ ${src.toUpperCase()}.` : `ℹ️ ${m.title}: ${src.toUpperCase()} không có phim khớp hoặc không còn tập trống.`;
    toast(n ? `✅ Đã sửa ${n} tập cho ${m.title}` : `ℹ️ Không sửa được ${m.title}`);
  } catch (e) {
    if (st) st.textContent = `❌ ${m.title}: ${(e && e.message) || "lỗi không rõ"}`;
    toast("❌ Lỗi: " + ((e && e.message) || "không rõ"));
  }
  admAuditLinks();
}
async function admCheckQ() {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?select=quality&limit=1`, { headers: SB_HEADERS });
    toast(r.ok ? "✅ Cột quality đã có" : "❌ Chưa có cột quality — chạy SQL ở mục Chất Lượng");
  } catch (e) { toast("❌ Không kiểm tra được, thử lại sau"); }
}

async function renderDashboard(reload) {
  if (reload) {
    const r = await loadFromStorage();
    if (r.length) { MOVIES = r; uploadedMovies = MOVIES.filter((m) => m.uploaded); updateStats(); renderManageList(); }
  }
  const L = MOVIES, td = new Date().toDateString(), S = L.filter(_isSeries);
  const set = (id, v) => { const e = _ad(id); if (e) e.textContent = v; };
  set("k-total", L.length); set("k-series", S.length); set("k-movie", L.length - S.length);
  set("k-airing", S.filter((m) => !_isDoneM(m)).length); set("k-done", S.filter(_isDoneM).length);
  set("k-4k", L.filter((m) => m.quality === "4K").length); set("k-noq", L.filter((m) => !m.quality).length);
  set("k-today", L.filter((m) => m.createdAt && new Date(m.createdAt).toDateString() === td).length);
  const nb = document.querySelector('.adm-nav-item[data-page="movies"]');
  if (nb) { const old = nb.querySelector(".ni-badge"); if (old) old.remove(); nb.insertAdjacentHTML("beforeend", `<span class="ni-badge">${L.length}</span>`); }
  _ad("dash-recent").innerHTML = [...L].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)).slice(0, 10).map((m) => _row(m)).join("") || `<div class="empty-t">Chưa có phim. Thêm phim đầu tiên ở mục Thêm phim mới.</div>`;
  const noDur = L.filter((m) => !/\d/.test(String((m.extra || {}).duration || "")));
  const attById = {};
  L.filter((m) => !m.quality || _badTotal(m)).forEach((m) => {
    attById[String(m.id)] = { m: m, tags: [`<span class="pill ${_badTotal(m) ? "r" : "o"}">${_badTotal(m) ? "Sai tổng tập" : "Thiếu chất lượng"}</span>`] };
  });
  noDur.forEach((m) => {
    const k = String(m.id);
    if (!attById[k]) attById[k] = { m: m, tags: [] };
    attById[k].tags.push(`<span class="pill o">Thiếu phút</span><button type="button" class="btn-s" style="padding:3px 7px;font-size:10.5px" onclick="event.stopPropagation();admFillOneDuration('${m.id}',true)">Lấy</button>`);
  });
  const attention = Object.values(attById);
  _ad("dash-attention").innerHTML = (attention.length
    ? `<div class="p-sub" style="padding:2px 2px 4px">Thiếu phút: ${noDur.length} · Chất lượng/tổng tập: ${attention.filter((x) => x.tags.some((t) => t.indexOf("Chất lượng") >= 0 || t.indexOf("tổng tập") >= 0)).length}</div>` + attention.map((x) => _row(x.m, x.tags.join(""))).join("")
    : `<div class="empty-t">Mọi phim đều ổn ✔</div>`);
  _ad("dash-genres").innerHTML = _bars(_count(L, _genres).map(([k, n]) => [k ? _gl(k) : "Chưa có", n]));
  _ad("dash-countries").innerHTML = _bars(_count(L, (m) => (m.country ? [m.country] : [])).map(([k, n]) => [k ? _cl(k) : "Chưa có", n]));
}

function admInit() {
  const main = document.querySelector(".adm-main");
  Object.keys(ADM_PAGES).forEach((k) => {
    if (_ad("pg-" + k)) return;
    const [ico, t, sub] = ADM_PAGES[k];
    main.insertAdjacentHTML("beforeend", `<section class="adm-page" id="pg-${k}"><div class="adm-page-hd"><div><h1>${t}</h1><div class="hd-sub">${sub}</div></div></div><div id="bd-${k}"></div></section>`);
  });
  const tb = _ad("tab-normal-films"); if (tb) tb.parentElement.style.display = "none"; // sidebar thay cho thanh tab cũ
  admExtraNav();
  admGo("dashboard");
}
/* ===== END ADMIN SHELL v2 ===== */

/* ===== V3: CRUD DANH MỤC + DANH SÁCH PHIM NÂNG CAO + CRAWLER TMDB ===== */
const TX_TYPES = { category: ["Thể loại phim", "🏷️"], country: ["Quốc gia", "🌍"], language: ["Ngôn ngữ", "🗣️"], format: ["Định dạng", "🎚️"], movietype: ["Kiểu phim", "🎞️"], server: ["Máy chủ", "🖥️"] };
Object.assign(ADM_PAGES, {
  apicfg: ["🔌", "Nguồn API", "Đổi Supabase và nguồn phim (NguonC / KKPhim / VodPhim) — lưu trong trình duyệt."],
  tmdb: ["🎬", "Crawler TMDB", "Quét danh sách từ TMDB, chọn poster rồi import vào thư viện."]
});
/* Những loại đã gộp vào trang xem tương ứng -> không tạo trang tx riêng nữa */
const TX_MERGED = { category: "genres", country: "countries", server: "servers" };
Object.keys(TX_TYPES).forEach((t) => {
  if (TX_MERGED[t]) return;
  ADM_PAGES["tx-" + t] = [TX_TYPES[t][1], TX_TYPES[t][0], "Thêm, sửa, xóa " + TX_TYPES[t][0].toLowerCase() + " trong hệ thống."];
  ADM_HOOK["tx-" + t] = () => txInit(t);
});
ADM_HOOK.tmdb = () => tmInit();
function admExtraNav() {
  const b = (k) => `<button class="adm-nav-item" data-page="${k}" onclick="admGo('${k}')"><span class="ni-ico">${ADM_PAGES[k][0]}</span><span class="ni-txt">${ADM_PAGES[k][1]}</span></button>`;
  // Mọi mục ít dùng đều nằm trong nhóm "Nâng cao" (đã có sẵn trong index.html).
  const wrap = _ad("adm-extra-nav") || _ad("adm-side");
  const keys = [...Object.keys(TX_TYPES).filter((t) => !TX_MERGED[t]).map((t) => "tx-" + t), "apicfg", "tmdb"];
  wrap.insertAdjacentHTML("beforeend", keys.filter((k) => ADM_PAGES[k]).map(b).join(""));
}

/* CRUD danh mục lồng ngay trong trang xem tương ứng (tránh 2 mục menu trùng nhau) */
function _txInline(bdId, type, title) {
  const bd = _ad(bdId);
  if (!bd || !TX_TYPES[type]) return;
  const t = title.toLowerCase();
  let stats = "";
  if (type === "category") {
    stats = _bars(_count(MOVIES, _genres).map(([k, n]) => [k ? _gl(k) : "Chưa có", n]));
  } else if (type === "country") {
    stats = _bars(_count(MOVIES, (m) => (m.country ? [m.country] : [])).map(([k, n]) => [k ? _cl(k) : "Chưa có", n]));
  } else if (type === "server") {
    const L = MOVIES, S = [["SV1", (m) => m.embedUrl || m.videoSource], ["SV2", (m) => m.embedUrl2], ["SV3", (m) => m.embedUrl3]];
    stats = `<div class="kpi-grid">${S.map(([n, f]) => { const k = L.filter(f).length; return `<div class="kpi"><div class="kpi-n ${k === L.length ? "g" : ""}">${k}<span style="font-size:13px;color:var(--muted)"> / ${L.length}</span></div><div class="kpi-l">${n} đã có link</div></div>`; }).join("")}</div>`;
  }
  /* Ghi đè toàn bộ nội dung cũ (danh sách accordion kiểu cũ) -> chỉ còn giao diện quản lý mới */
  bd.innerHTML = `<div class="adm-tx-merged"><div class="panel"><h3>📊 Số phim theo ${t}</h3><div class="p-sub">Thống kê nhanh từ thư viện hiện tại.</div>${stats}</div><div id="bd-tx-${type}"></div></div>`;
  txInit(type);
}

/* --- Trang Nguồn API: tự đổi Supabase + nguồn phim --- */
const API_CFG_FIELDS = [
  ["sb_url", "Supabase URL", "https://<project>.supabase.co"],
  ["sb_key", "Supabase anon key", "eyJhbGciOi..."],
  ["movie_api", "NguonC API base (SV1)", "https://phim.nguonc.com/api"],
  ["kkphim_api", "KKPhim API base (SV2)", "https://phimapi.com"],
  ["vodphim_api", "VodPhim API base (SV3)", "https://api.xink.pro/api/content"],
];
function apiCfgInit() {
  const cur = { sb_url: SB_URL, sb_key: SB_KEY, movie_api: MOVIE_API_BASE, kkphim_api: KKPHIM_API_BASE, vodphim_api: VODPHIM_API_BASE };
  const f = ([k, label, ph]) => `<div class="form-row" style="margin-bottom:10px"><label style="display:block;font-size:11.5px;color:#7c8296;margin-bottom:5px">${label}</label><input class="form-input" id="cfg-${k}" type="text" value="${_esc(cur[k] || "")}" placeholder="${ph}" style="width:100%;box-sizing:border-box"></div>`;
  _ad("bd-apicfg").innerHTML = `<div class="hint">Cấu hình lưu trong trình duyệt này. Đổi xong bấm <b>Lưu & tải lại</b> để áp dụng cho toàn bộ trang.</div><div class="panel"><h3>🔌 Nguồn API</h3><div class="p-sub">Supabase là nơi lưu phim; 3 nguồn còn lại dùng để import phim và đồng bộ tập.</div><div style="margin-top:12px">${API_CFG_FIELDS.map(f).join("")}</div><div class="crud-bar" style="margin-top:4px"><button class="btn-a" onclick="apiCfgSave()">💾 Lưu & tải lại</button><button class="btn-g" onclick="apiCfgReset()">↩️ Khôi phục mặc định</button></div></div>`;
}
function apiCfgSave() {
  const url = (_ad("cfg-sb_url")?.value || "").trim();
  const key = (_ad("cfg-sb_key")?.value || "").trim();
  if (!/^https?:\/\//i.test(url) || key.length < 20) { toast("❌ Supabase URL hoặc anon key chưa hợp lệ"); return; }
  let ok = true;
  API_CFG_FIELDS.forEach(([k]) => {
    const v = (_ad("cfg-" + k)?.value || "").trim();
    try {
      if (!v || v === (CFG_DEFAULTS[k] || "")) localStorage.removeItem("np_cfg_" + k);
      else localStorage.setItem("np_cfg_" + k, v);
    } catch (e) { ok = false; }
  });
  toast(ok ? "✅ Đã lưu cấu hình — đang tải lại..." : "❌ Trình duyệt không cho lưu cấu hình");
  if (ok) setTimeout(() => location.reload(), 600);
}
function apiCfgReset() {
  if (!confirm("Khôi phục toàn bộ nguồn API về mặc định?")) return;
  API_CFG_FIELDS.forEach(([k]) => { try { localStorage.removeItem("np_cfg_" + k); } catch (e) {} });
  toast("↩️ Đã khôi phục mặc định — đang tải lại...");
  setTimeout(() => location.reload(), 600);
}
const _nk = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]/g, "");
const _slug = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/* --- 1) CRUD danh mục (bảng Supabase: taxonomies) --- */
let TX_DATA = {}, TX_Q = {};
const TX_SQL = "create table taxonomies (id bigint generated always as identity primary key, type text not null, name text not null, slug text, description text, seo_title text, seo_keywords text, created_at timestamptz default now());\nalter table taxonomies enable row level security;\ncreate policy \"admin_all\" on taxonomies for all using (true) with check (true);";
async function txInit(t) {
  _ad("bd-tx-" + t).innerHTML = `<div class="empty-t">⏳ Đang tải...</div>`;
  try { const r = await fetch(`${SB_URL}/rest/v1/taxonomies?type=eq.${t}&order=id.desc&limit=1000`, { headers: SB_HEADERS }); if (!r.ok) throw 0; TX_DATA[t] = await r.json(); } catch (e) { TX_DATA[t] = null; }
  txDraw(t);
}
function txDraw(t) {
  const bd = _ad("bd-tx-" + t), d = TX_DATA[t], f = (id, ph) => `<input type="text" class="form-input" id="tx-${id}-${t}" placeholder="${ph}">`;
  if (!d) { bd.innerHTML = `<div class="hint">Chưa có bảng <code>taxonomies</code> trên Supabase. Chạy SQL này một lần trong SQL Editor rồi tải lại trang (policy này mở quyền ghi giống bảng movies hiện tại):<code style="display:block;white-space:pre-wrap;margin-top:8px">${_esc(TX_SQL)}</code></div>`; return; }
  bd.innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;align-items:start"><div class="panel"><h3>Thêm mới ${TX_TYPES[t][0]}</h3><div style="display:flex;flex-direction:column;gap:9px;margin-top:10px">${f("name", "Tên hiển thị *")}${f("slug", "Slug (để trống sẽ tự sinh)")}${f("desc", "Mô tả SEO")}${f("title", "Tiêu đề SEO")}${f("kw", "Từ khóa SEO")}<button class="btn-a" onclick="txAdd('${t}')">Thêm vào hệ thống</button></div></div><div class="panel"><div class="crud-bar"><input type="text" placeholder="Tìm kiếm..." oninput="TX_Q['${t}']=this.value;txRows('${t}')"><button class="btn-d" onclick="txDel('${t}')">Xóa mục đã chọn</button>${TX_WEB_TYPES.includes(t) ? `<button class="btn-a" onclick="txSyncWeb('${t}')">🔄 Đồng bộ từ web phim</button>` : ""}${d.length ? "" : `<button class="btn-s" onclick="txSeed('${t}')">Nhập danh sách mặc định</button>`}</div><div class="tbl-wrap" id="tx-rows-${t}"></div></div></div>`;
  txRows(t);
}
function txRows(t) {
  const q = _nk(TX_Q[t] || ""), L = (TX_DATA[t] || []).filter((x) => !q || _nk(x.name + x.slug).includes(q));
  _ad("tx-rows-" + t).innerHTML = `<table class="tbl"><thead><tr><th><input type="checkbox" onchange="document.querySelectorAll('.txc-${t}').forEach(c=>c.checked=this.checked)"></th><th>ID</th><th>Tên / Slug</th><th></th></tr></thead><tbody>${L.map((x) => `<tr><td><input type="checkbox" class="txc-${t}" value="${x.id}"></td><td class="td-code">#${x.id}</td><td><b>${_esc(x.name)}</b><div class="td-code">${_esc(x.slug)}</div></td><td class="td-act"><button class="btn-s" onclick="txEdit('${t}',${x.id})">Sửa</button></td></tr>`).join("") || `<tr><td colspan="4" class="empty-t">Chưa có mục nào.</td></tr>`}</tbody></table>`;
}
async function txAdd(t) {
  const v = (id) => (_ad(`tx-${id}-${t}`) || {}).value?.trim() || "", name = v("name");
  if (!name) { toast("❌ Nhập tên hiển thị"); return; }
  const row = { type: t, name, slug: v("slug") || _slug(name), description: v("desc"), seo_title: v("title"), seo_keywords: v("kw") };
  const r = await fetch(`${SB_URL}/rest/v1/taxonomies`, { method: "POST", headers: SB_HEADERS, body: JSON.stringify(row) });
  toast(r.ok ? "✅ Đã thêm: " + name : "❌ Thêm thất bại"); if (r.ok) txInit(t);
}
async function txEdit(t, id) {
  const x = TX_DATA[t].find((y) => y.id === id), name = prompt("Tên mới:", x.name); if (!name || name === x.name) return;
  const r = await fetch(`${SB_URL}/rest/v1/taxonomies?id=eq.${id}`, { method: "PATCH", headers: SB_HEADERS, body: JSON.stringify({ name, slug: _slug(name) }) });
  toast(r.ok ? "✅ Đã đổi tên" : "❌ Sửa thất bại"); if (r.ok) txInit(t);
}
async function txDel(t) {
  const ids = [...document.querySelectorAll(".txc-" + t + ":checked")].map((c) => c.value);
  if (!ids.length) { toast("ℹ️ Chưa chọn mục nào"); return; }
  if (!confirm(`Xóa ${ids.length} mục đã chọn?`)) return;
  const r = await fetch(`${SB_URL}/rest/v1/taxonomies?id=in.(${ids.join(",")})`, { method: "DELETE", headers: SB_HEADERS });
  toast(r.ok ? "🗑️ Đã xóa " + ids.length + " mục" : "❌ Xóa thất bại"); txInit(t);
}
/* Danh mục chuẩn lấy từ bộ lọc Quốc gia / Thể loại / Ngôn ngữ của web phim.
   Các loại còn lại giữ danh sách mặc định cũ. */
const TX_WEB_TYPES = ["category", "country", "language"];
function TX_WEB_SEED(t) {
  if (t === "category") return GENRE_WEB.map(([, name, slug]) => ({ name, slug }));
  if (t === "country") return COUNTRY_WEB.map(([, name, slug]) => ({ name, slug }));
  if (t === "language") return LANG_WEB.map(([slug, name]) => ({ name, slug }));
  const S = { format: ["4K", "HD"], movietype: ["Phim lẻ", "Phim bộ", "Hoạt hình", "TV Shows"], server: ["SV1 - NguonC", "SV2 - KKPhim", "SV3 - VodPhim"] }[t] || [];
  return S.map((name) => ({ name, slug: _slug(name) }));
}
async function txSeed(t) {
  const S = TX_WEB_SEED(t);
  if (!S.length) { toast("❌ Chưa có danh sách mặc định cho mục này"); return; }
  const r = await fetch(`${SB_URL}/rest/v1/taxonomies`, { method: "POST", headers: SB_HEADERS, body: JSON.stringify(S.map((x) => ({ type: t, ...x }))) });
  toast(r.ok ? "✅ Đã nhập " + S.length + " mục mặc định" : "❌ Nhập thất bại"); txInit(t);
}
async function txSyncWeb(t) {
  const S = TX_WEB_SEED(t);
  if (!S.length) return;
  if (!confirm(`Thay toàn bộ ${TX_TYPES[t][0]} bằng ${S.length} mục chuẩn từ web phim?\n(Phim đã lưu không bị đổi, chỉ thay danh mục trong Supabase.)`)) return;
  const del = await fetch(`${SB_URL}/rest/v1/taxonomies?type=eq.${t}`, { method: "DELETE", headers: SB_HEADERS });
  if (!del.ok) { toast("❌ Xóa danh mục cũ thất bại"); return; }
  const r = await fetch(`${SB_URL}/rest/v1/taxonomies`, { method: "POST", headers: SB_HEADERS, body: JSON.stringify(S.map((x) => ({ type: t, ...x }))) });
  toast(r.ok ? `✅ Đã đồng bộ ${S.length} mục từ web phim` : "❌ Đồng bộ thất bại"); txInit(t);
}

/* --- 2) Danh sách phim: bộ lọc, chọn nhiều, ẩn / hiện (cột movies.hidden) --- */
const LS = { q: "", type: "", genre: "", country: "", status: "", page: 1, sel: new Set() };
const LS_PER = 100;
let HIDDEN = new Set(), HIDDEN_OK = true;
async function lsInit() {
  try { const r = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?select=id&hidden=eq.true&limit=5000`, { headers: SB_HEADERS }); HIDDEN_OK = r.ok; HIDDEN = new Set(r.ok ? (await r.json()).map((x) => String(x.id)) : []); } catch (e) { HIDDEN_OK = false; }
  const op = (a, all, cur) => `<option value="">${all}</option>` + a.map(([v, l]) => `<option value="${v}"${String(cur ?? "") === String(v) ? " selected" : ""}>${l}</option>`).join("");
  const ct = [...(_ad("u-country")?.options || [])].filter((o) => o.value).map((o) => [o.value, o.textContent]);
  const sel = (k, o) => `<select class="form-input" style="width:auto" onchange="LS.${k}=this.value;LS.page=1;lsDraw()">${o}</select>`;
  _ad("bd-list").innerHTML = `${HIDDEN_OK ? "" : `<div class="hint">Chưa có cột <code>hidden</code> nên chưa ẩn được phim. Chạy SQL: <code>ALTER TABLE movies ADD COLUMN hidden boolean default false;</code> Web xem phim cũng cần lọc <code>hidden=false</code> thì phim mới biến mất thật.</div>`}<div class="crud-bar"><input type="text" placeholder="Tìm tên phim..." value="${_esc(LS.q)}" oninput="LS.q=this.value;LS.page=1;lsDraw()">${sel("type", op([["series", "Phim bộ"], ["movie", "Phim lẻ"]], "Tất cả kiểu phim", LS.type))}${sel("genre", op(GENRE_WEB.map(([c, l]) => [c, l]), "Tất cả thể loại", LS.genre))}${sel("country", op(ct, "Quốc gia", LS.country))}${sel("status", op([["shown", "Hiển thị"], ["hidden", "Đã ẩn"]], "Trạng thái", LS.status))}</div><div class="crud-bar" id="ls-bulk"></div><div class="panel tbl-wrap" id="ls-body"></div>`;
  lsDraw();
}
function lsDraw() {
  const q = _nk(LS.q), L = MOVIES.filter((m) => (!q || _nk(m.title + m.titleEn).includes(q)) && (!LS.type || (m.type || "movie") === LS.type) && (!LS.genre || _genres(m).includes(LS.genre)) && (!LS.country || m.country === LS.country) && (!LS.status || (LS.status === "hidden") === HIDDEN.has(String(m.id))));
  const pages = Math.max(1, Math.ceil(L.length / LS_PER));
  if (!LS.page || LS.page < 1) LS.page = 1;
  if (LS.page > pages) LS.page = pages;
  const _start = (LS.page - 1) * LS_PER, _rows = L.slice(_start, _start + LS_PER);
  _ad("ls-body").innerHTML = `<table class="tbl"><thead><tr><th><input type="checkbox" onchange="lsPickAll(this.checked)"></th><th>ID</th><th>Tên phim</th><th>Kiểu</th><th>Ngày thêm</th><th>Trạng thái</th><th></th></tr></thead><tbody>${_rows.map((m) => { const h = HIDDEN.has(String(m.id)), id = m.id; return `<tr><td><input type="checkbox" ${LS.sel.has(String(id)) ? "checked" : ""} onchange="lsPick('${id}',this.checked)"></td><td class="td-code">#${id}</td><td><div style="display:flex;align-items:center;gap:9px">${m.poster ? `<img src="${_esc(m.poster)}" style="width:30px;height:42px;object-fit:cover;border-radius:4px" loading="lazy">` : ""}<div><a href="#" onclick="admEdit('${id}');return false"><b>${_esc(m.title)}</b></a><div class="td-code">Năm: ${_esc(m.year || "–")}</div></div></div></td><td><span class="pill m">${_isSeries(m) ? "Series" : "Movie"}</span></td><td class="td-code">${_esc((m.createdAt || "").slice(0, 10))}</td><td><span class="pill ${h ? "r" : "g"}" style="cursor:pointer" onclick="lsSetHidden(['${id}'],${!h})">${h ? "Đã ẩn" : "Hiển thị"}</span></td><td class="td-act"><button class="btn-s" onclick="admEdit('${id}')">Sửa</button> <button class="btn-d" onclick="lsDel(['${id}'])">Xóa</button></td></tr>`; }).join("") || `<tr><td colspan="7" class="empty-t">Không có phim khớp bộ lọc.</td></tr>`}</tbody></table>${_pager(L, _start, _rows.length, pages)}`;
  lsBulk(L.length);
}
function _pager(L, start, shown, pages) {
  return `<div class="crud-bar" style="justify-content:space-between;align-items:center;margin-top:10px"><span style="font-size:12px;color:var(--muted)">${L.length ? (start + 1) + "–" + (start + shown) + " / " + L.length + " phim" : "0 phim"}</span><span style="display:flex;align-items:center;gap:8px;font-size:12px"><button class="btn-g"${LS.page <= 1 ? " disabled" : ""} onclick="lsGoPage(${LS.page - 1})">‹ Trước</button><b>Trang ${LS.page}/${pages}</b><button class="btn-g"${LS.page >= pages ? " disabled" : ""} onclick="lsGoPage(${LS.page + 1})">Sau ›</button></span></div>`;
}
function lsGoPage(p) { LS.page = Math.max(1, p); lsDraw(); const b = _ad("ls-body"); if (b) b.scrollIntoView({ behavior: "smooth", block: "start" }); }
function lsBulk(n) {
  const k = LS.sel.size;
  _ad("ls-bulk").innerHTML = `<span style="font-size:12px;color:var(--muted)">${n == null ? "" : n + " phim · "}Đã chọn ${k}</span>` + (k ? `<button class="btn-g" onclick="lsSetHidden([...LS.sel],true)">Ẩn</button><button class="btn-g" onclick="lsSetHidden([...LS.sel],false)">Hiện</button><button class="btn-d" onclick="lsDel([...LS.sel])">Xóa</button>` : "");
}
function lsPick(id, on) { on ? LS.sel.add(id) : LS.sel.delete(id); lsBulk(); }
function lsPickAll(on) { document.querySelectorAll("#ls-body tbody input[type=checkbox]").forEach((c) => { c.checked = on; const id = c.getAttribute("onchange").match(/'([^']+)'/)[1]; on ? LS.sel.add(id) : LS.sel.delete(id); }); lsBulk(); }
async function lsSetHidden(ids, v) {
  if (!ids.length) return;
  const r = await fetch(`${SB_URL}/rest/v1/${SB_TABLE}?id=in.(${ids.join(",")})`, { method: "PATCH", headers: SB_HEADERS, body: JSON.stringify({ hidden: v }) });
  if (!r.ok) { toast("❌ Chưa có cột hidden — chạy ALTER TABLE movies ADD COLUMN hidden boolean default false;"); HIDDEN_OK = false; return; }
  ids.forEach((i) => (v ? HIDDEN.add(String(i)) : HIDDEN.delete(String(i))));
  toast((v ? "🙈 Đã ẩn " : "👁️ Đã hiện ") + ids.length + " phim"); lsDraw();
}
async function lsDel(ids) {
  if (!ids.length || !confirm(`Xóa ${ids.length} phim? Không thể hoàn tác.`)) return;
  for (const i of ids) { await deleteMovieFromDB(i); LS.sel.delete(String(i)); }
  const gone = new Set(ids.map(String));
  MOVIES = MOVIES.filter((m) => !gone.has(String(m.id))); uploadedMovies = MOVIES.filter((m) => m.uploaded);
  updateStats(); renderManageList(); toast("🗑️ Đã xóa " + ids.length + " phim"); lsDraw();
}

/* --- 3) Crawler TMDB: lưới poster -> chọn -> import --- */
let TM = { items: [], sel: new Set(), page: 1, pages: 1, media: "movie" };
const TM_G = { 28: "action", 12: "adventure", 16: "anime", 35: "comedy", 80: "crime", 99: "documentary", 18: "drama", 10751: "family", 14: "fantasy", 36: "classic", 27: "horror", 10402: "music", 9648: "mystery", 10749: "romance", 878: "scifi", 10770: "tvshow", 53: "mystery", 10752: "war", 37: "adventure", 10759: "action", 10762: "family", 10764: "tvshow", 10765: "scifi", 10766: "drama", 10767: "tvshow", 10768: "war" };
function tmInit() {
  let k = ""; try { k = localStorage.getItem("np_tmdb_key") || ""; } catch (e) {}
  const s = (id, o) => `<select class="form-input" style="width:auto" id="${id}">${o}</select>`;
  _ad("bd-tmdb").innerHTML = `<div class="hint">Cần khóa TMDB (API Key v3 hoặc Read Access Token), lấy miễn phí tại themoviedb.org/settings/api. Khóa chỉ lưu trong trình duyệt của bạn. Phim import chưa có link xem: dùng <b>Đồng bộ link tập</b> để tự điền SV1–SV3.</div><div class="crud-bar"><input type="text" id="tm-key" placeholder="TMDB API key / token" value="${_esc(k)}">${s("tm-media", '<option value="movie">Phim lẻ</option><option value="tv">Phim bộ</option>')}${s("tm-kind", '<option value="popular">Phổ biến</option><option value="top_rated">Đánh giá cao</option><option value="trending">Thịnh hành tuần</option><option value="now">Đang chiếu</option>')}${s("tm-lang", '<option value="vi-VN">Tiếng Việt</option><option value="en-US">English</option>')}<button class="btn-a" onclick="tmScan(1)">🔍 Quét</button></div><div class="crud-bar" id="tm-bar"></div><div id="tm-grid"></div>`;
}
async function tmGet(path) {
  const k = _ad("tm-key").value.trim(), bearer = k.length > 40;
  const r = await fetch(`https://api.themoviedb.org/3/${path}${path.includes("?") ? "&" : "?"}language=${_ad("tm-lang").value}${bearer ? "" : "&api_key=" + encodeURIComponent(k)}`, { headers: bearer ? { Authorization: "Bearer " + k } : {} });
  if (!r.ok) throw new Error(r.status === 401 ? "Khóa TMDB không hợp lệ" : "TMDB lỗi " + r.status);
  return r.json();
}
async function tmScan(pg) {
  if (!_ad("tm-key").value.trim()) { toast("❌ Nhập khóa TMDB trước"); return; }
  try { localStorage.setItem("np_tmdb_key", _ad("tm-key").value.trim()); } catch (e) {}
  const media = _ad("tm-media").value, kind = _ad("tm-kind").value;
  const path = kind === "trending" ? `trending/${media}/week` : kind === "now" ? (media === "tv" ? "tv/on_the_air" : "movie/now_playing") : `${media}/${kind}`;
  _ad("tm-grid").innerHTML = `<div class="empty-t">⏳ Đang quét TMDB...</div>`;
  try {
    const d = await tmGet(`${path}?page=${pg}`);
    TM = { items: (d.results || []).filter((x) => x.poster_path), sel: new Set(), page: pg, pages: Math.min(d.total_pages || 1, 500), media };
    tmDraw();
  } catch (e) { _ad("tm-grid").innerHTML = `<div class="empty-t">❌ ${_esc(e.message)}</div>`; }
}
const _tmHas = (x) => MOVIES.some((m) => _nk(m.title) === _nk(x.title || x.name) || (_nk(m.titleEn) && _nk(m.titleEn) === _nk(x.original_title || x.original_name)));
function tmDraw() {
  _ad("tm-bar").innerHTML = `<span style="font-size:12px;color:var(--muted)">Trang ${TM.page} / ${TM.pages} · Đã chọn ${TM.sel.size}</span><button class="btn-g" ${TM.page > 1 ? "" : "disabled"} onclick="tmScan(${TM.page - 1})">‹ Trước</button><button class="btn-g" ${TM.page < TM.pages ? "" : "disabled"} onclick="tmScan(${TM.page + 1})">Sau ›</button><button class="btn-g" onclick="tmAll()">Chọn tất cả (chưa có)</button><button class="btn-a" onclick="tmImport()">⬇️ Import đã chọn (${TM.sel.size})</button>`;
  _ad("tm-grid").innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:10px">${TM.items.map((x) => { const has = _tmHas(x), on = TM.sel.has(x.id), t = x.title || x.name, y = (x.release_date || x.first_air_date || "").slice(0, 4); return `<div onclick="${has ? "" : `tmPick(${x.id})`}" style="position:relative;cursor:${has ? "default" : "pointer"};opacity:${has ? .45 : 1};border:2px solid ${on ? "var(--accent)" : "transparent"};border-radius:9px;overflow:hidden;background:var(--card)"><img src="https://image.tmdb.org/t/p/w342${x.poster_path}" loading="lazy" style="width:100%;aspect-ratio:2/3;object-fit:cover;display:block"><div style="padding:6px 7px;font-size:11.5px;font-weight:650;line-height:1.3">${_esc(t)}<div style="color:var(--muted);font-weight:500">${y}${has ? ' · <span class="pill g">Đã có</span>' : ""}</div></div>${on ? '<div style="position:absolute;top:6px;right:6px;background:var(--accent);color:#000;border-radius:50%;width:20px;height:20px;text-align:center;font-weight:800;font-size:13px;line-height:20px">✓</div>' : ""}</div>`; }).join("") || '<div class="empty-t">Không có kết quả.</div>'}</div>`;
}
function tmPick(id) { TM.sel.has(id) ? TM.sel.delete(id) : TM.sel.add(id); tmDraw(); }
function tmAll() { TM.items.filter((x) => !_tmHas(x)).forEach((x) => TM.sel.add(x.id)); tmDraw(); }
async function tmImport() {
  const ids = [...TM.sel]; if (!ids.length) { toast("ℹ️ Chưa chọn phim nào"); return; }
  const codes = [...(_ad("u-country")?.options || [])].map((o) => o.value).filter(Boolean);
  let ok = 0;
  for (let i = 0; i < ids.length; i++) {
    toast(`⏳ Đang import ${i + 1}/${ids.length}...`);
    try {
      const d = await tmGet(`${TM.media}/${ids[i]}`), tv = TM.media === "tv", tot = d.number_of_episodes || 0;
      const cc = ((d.origin_country || [])[0] || ((d.production_countries || [])[0] || {}).iso_3166_1 || "").toLowerCase();
      const film = {
        title: d.title || d.name, titleEn: d.original_title || d.original_name || "", year: (d.release_date || d.first_air_date || "").slice(0, 4),
        genre: [...new Set((d.genres || []).map((g) => TM_G[g.id]).filter(Boolean))].join(","), country: codes.includes(cc) ? cc : "",
        type: tv ? "series" : "movie", rating: d.vote_average ? d.vote_average.toFixed(1) : "N/A", ep: tv ? (tot ? `Tập 0/${tot}` : "Đang cập nhật") : "Full",
        badge: tv ? "hd" : "full", quality: "", sub: "Vietsub", poster: d.poster_path ? "https://image.tmdb.org/t/p/w500" + d.poster_path : "",
        backdrop: d.backdrop_path ? "https://image.tmdb.org/t/p/w1280" + d.backdrop_path : null, desc: d.overview || "", uploaded: true, videoSource: "dual",
        videoFile: null, embedUrl: null, embedUrl2: null, embedUrl3: null, ophimSlug: null, episodes: [], totalEp: tv ? tot || null : null, currentEp: tv ? 0 : null,
        epStatus: tv ? (d.status === "Ended" ? "Hoàn thành" : "Đang chiếu") : null, seriesGroup: null, partNumber: null, createdAt: new Date().toISOString()
      };
      if (await saveMovieToDB(film)) ok++;
    } catch (e) { toast("❌ " + e.message); break; }
    await new Promise((r) => setTimeout(r, 250));
  }
  await renderDashboard(true); TM.sel.clear(); tmDraw();
  toast(`✅ Đã import ${ok}/${ids.length} phim. Dùng "Đồng bộ link tập" để điền link xem.`);
}
/* ===== END V3 ===== */


async function bootAdmin() {
  document.documentElement.classList.remove("np-has-session");
  try { _initImporterFilters(); } catch (e) { console.warn("initImporterFilters:", e); }
  try { admInit(); } catch (e) { console.error("admInit:", e); } // dựng menu + trang ngay, không chờ tải dữ liệu
  const _ls = _ad("loading-screen"); if (_ls) setTimeout(hideLoadingScreen, 2500);
  const safetyTimer = setTimeout(hideLoadingScreen, 8000);
  try {
    const moviesP = loadFromStorage();
    const heroP = loadHeroSelection();
    let loaded = await moviesP;
    if (!loaded.length) { await new Promise(r => setTimeout(r, 1500)); loaded = await loadFromStorage(); }
    MOVIES = loaded;
    uploadedMovies = MOVIES.filter(m => m.uploaded);
    await heroP;
    updateStats();
    renderManageList();
    loadAdminNotifs();
    // Tự điền tập/link SV1 (NguonC) còn thiếu — chạy NỀN sau khi trang đã hiển thị,
    // không chặn giao diện. (bấm Stop trong console: _sv1AutoRunning = true)
    setTimeout(() => { autoFillMissingSV1().catch((e) => console.warn("autoFillMissingSV1:", e)); }, 2500);
  } catch (e) {
    console.error("Lỗi khởi động:", e);
  } finally {
    clearTimeout(safetyTimer);
    try { admRefresh(); } catch (e) { console.error("admRefresh:", e); }
    hideLoadingScreen();
  }
}

window.addEventListener("DOMContentLoaded", bootAdmin);

