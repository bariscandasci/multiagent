(function () {
  const SLUG = "karabuk-universitesi";
  const PAGE_SIZE = 48;
  const state = {
    uni: null,
    faculties: [],
    professors: [],
    totalProfessors: 0,
    offset: 0,
    selectedDept: "",
    selectedProf: null,
    materials: [],
    courses: [],
    matTab: "all",
    query: "",
  };

  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null && !(text instanceof Node) && !Array.isArray(text)) node.textContent = text;
    if (Array.isArray(text)) text.forEach((child) => { if (child) node.append(child); });
    else if (text instanceof Node) node.append(text);
    return node;
  }

  function toast(msg, kind) {
    if (window.bcdToast) window.bcdToast(msg, kind || "success");
  }

  async function api(path, options) {
    const init = Object.assign({ credentials: "same-origin" }, options || {});
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    init.signal = ctrl.signal;
    try {
      const response = await fetch(path, init);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.detail || "İşlem yapılamadı.");
      return body;
    } catch (error) {
      if (error && error.name === "AbortError") throw new Error("Sunucu yanıt vermedi. Sayfayı yenile veya Kadroyu Yerleştir’e bas.");
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function initials(name) {
    return String(name || "?")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0).toLocaleUpperCase("tr"))
      .join("") || "?";
  }

  function typeLabel(kind) {
    return ({ not: "Ders Notu", cikmis: "Çıkmış Soru", slayt: "Slayt" })[kind] || kind;
  }

  function setStatus(text) {
    const status = $("uni-status");
    if (status) status.textContent = text || "";
  }

  function openView() {
    if (window.showView) window.showView("universities", "universities");
    loadCatalog();
  }

  async function loadCatalog() {
    // İzni olmayanlar yalnız "yakında" kartını görür; API zaten 403 döner, boşuna istek atılmaz.
    if (document.body.classList.contains("no-private")) return;
    setStatus("Yükleniyor…");
    try {
      const detail = await api("/api/universities/" + encodeURIComponent(SLUG));
      state.uni = detail.university;
      state.faculties = detail.faculties || [];
      paintHero(detail.counts || {});
      paintDeptFilter();
      state.offset = 0;
      await loadProfessors({ reset: true });
      setStatus("");
    } catch (error) {
      setStatus(error.message || String(error));
    }
  }

  function paintHero(counts) {
    const name = $("uni-hero-name");
    const meta = $("uni-hero-meta");
    const stats = $("uni-hero-stats");
    if (name) name.textContent = (state.uni && state.uni.name) || "Karabük Üniversitesi";
    if (meta) meta.textContent = ((state.uni && state.uni.city) || "Karabük") + " · " + ((state.uni && state.uni.domain) || "karabuk.edu.tr");
    if (stats) {
      stats.replaceChildren(
        el("span", "uni-stat", [(el("strong", "", String(counts.departments || 0))), el("em", "", "Bölüm")]),
        el("span", "uni-stat", [(el("strong", "", String(counts.professors || 0))), el("em", "", "Hoca")]),
        el("span", "uni-stat", [(el("strong", "", String(counts.materials || 0))), el("em", "", "Materyal")]),
      );
    }
  }

  function paintDeptFilter() {
    const select = $("uni-dept-filter");
    if (!select) return;
    const prev = select.value;
    select.replaceChildren();
    select.append(el("option", "", "Tüm bölümler"));
    select.options[0].value = "";
    (state.faculties || []).forEach((fac) => {
      const group = document.createElement("optgroup");
      group.label = fac.name || "Fakülte";
      (fac.departments || []).forEach((dep) => {
        const opt = el("option", "", dep.department_name);
        opt.value = dep.id;
        group.append(opt);
      });
      select.append(group);
    });
    if (prev) select.value = prev;
  }

  async function loadProfessors(options) {
    const reset = !!(options && options.reset);
    const append = !!(options && options.append);
    if (reset) {
      state.offset = 0;
      state.professors = [];
    }
    const q = state.query || "";
    const dept = state.selectedDept || "";
    const params = new URLSearchParams();
    if (dept) params.set("department_id", dept);
    if (q) params.set("q", q);
    params.set("limit", String(PAGE_SIZE));
    params.set("offset", String(append ? state.offset : 0));
    const body = await api("/api/universities/" + encodeURIComponent(SLUG) + "/professors?" + params.toString());
    const page = body.professors || [];
    state.totalProfessors = Number(body.total || page.length || 0);
    if (append) state.professors = state.professors.concat(page);
    else state.professors = page;
    state.offset = state.professors.length;
    paintProfessorGrid();
  }

  function paintProfessorGrid() {
    const grid = $("uni-prof-grid");
    if (!grid) return;
    grid.replaceChildren();
    if (!state.professors.length) {
      grid.append(el("div", "uni-empty", "Bu filtrede hoca bulunamadı."));
      return;
    }
    const frag = document.createDocumentFragment();
    state.professors.forEach((prof) => {
      const card = el("button", "uni-prof-card");
      card.type = "button";
      const face = el("span", "uni-prof-face");
      if (prof.photo_url) {
        const img = el("img");
        img.src = prof.photo_url;
        img.alt = "";
        img.loading = "lazy";
      img.decoding = "async";
        img.decoding = "async";
        img.onerror = () => { face.textContent = initials(prof.full_name); img.remove(); };
        face.append(img);
      } else face.textContent = initials(prof.full_name);
      const counts = prof.material_counts || {};
      const contactBits = [];
      if (prof.email) contactBits.push(el("span", "uni-prof-mail", prof.email));
      if (prof.phone) contactBits.push(el("span", "uni-prof-phone", prof.phone));
      card.append(
        face,
        el("div", "uni-prof-body", [
          el("span", "uni-prof-title", prof.title || "Öğretim Üyesi"),
          el("strong", "", prof.full_name || "—"),
          el("span", "uni-prof-dept", prof.department_name || ""),
          contactBits.length ? el("div", "uni-prof-contact", contactBits) : null,
          el("div", "uni-prof-counts", [
            el("span", "", (counts.not || 0) + " not"),
            el("span", "", (counts.cikmis || 0) + " çıkmış"),
            el("span", "", (counts.slayt || 0) + " slayt"),
          ]),
        ]),
      );
      card.addEventListener("click", () => openProfessor(prof));
      frag.append(card);
    });
    grid.append(frag);

    if (state.professors.length < state.totalProfessors) {
      const more = el("button", "uni-btn uni-load-more", "Daha fazla göster (" + state.professors.length + " / " + state.totalProfessors + ")");
      more.type = "button";
      more.addEventListener("click", () => {
        more.disabled = true;
        loadProfessors({ append: true })
          .catch((error) => toast(error.message || String(error), "error"))
          .finally(() => { more.disabled = false; });
      });
      grid.append(more);
    }
  }

  async function openProfessor(prof) {
    state.selectedProf = prof;
    state.matTab = "all";
    const panel = $("uni-archive");
    if (panel) panel.hidden = false;
    const title = $("uni-archive-title");
    const sub = $("uni-archive-sub");
    if (title) title.textContent = prof.full_name || "Hoca";
    if (sub) {
      sub.textContent = [prof.title, prof.department_name, prof.email, prof.phone].filter(Boolean).join(" · ");
    }
    document.querySelectorAll(".uni-mat-tab").forEach((btn) => {
      btn.classList.toggle("is-on", btn.dataset.matTab === "all");
    });
    await loadMaterials();
    panel && panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  async function loadMaterials() {
    if (!state.selectedProf) return;
    const type = state.matTab === "all" ? "" : state.matTab;
    const qs = type ? ("?type=" + encodeURIComponent(type)) : "";
    const body = await api("/api/professors/" + encodeURIComponent(state.selectedProf.id) + "/materials" + qs);
    state.materials = body.materials || [];
    state.courses = body.courses || [];
    paintMaterials();
  }

  function paintMaterials() {
    const list = $("uni-mat-list");
    if (!list) return;
    list.replaceChildren();

    const courses = state.courses || [];
    if (!courses.length && !state.materials.length) {
      list.append(el("div", "uni-empty", "Bu hoca için henüz ders kaydı yok. Kadroyu yerleştirip dersleri yükleyin."));
      return;
    }

    if (courses.length) {
      courses.forEach((course) => {
        const card = el("article", "uni-course-card");
        const counts = course.counts || {};
        card.append(
          el("div", "uni-course-head", [
            el("strong", "", course.course_name || "Ders"),
            el("span", "uni-course-years", course.years || ""),
          ]),
          el("div", "uni-course-slots", [
            slotBlock(course, "not", "Not", counts.not || 0),
            slotBlock(course, "cikmis", "Çıkmış", counts.cikmis || 0),
            slotBlock(course, "slayt", "Slayt", counts.slayt || 0),
          ]),
        );
        list.append(card);
      });
      return;
    }

    state.materials.forEach((mat) => {
      const card = el("article", "uni-mat-card");
      card.append(
        el("div", "uni-mat-main", [
          el("span", "uni-mat-kind", typeLabel(mat.material_type)),
          el("strong", "", mat.title || mat.course_name || "Materyal"),
          el("p", "", [mat.course_name, mat.exam_term, mat.academic_year].filter(Boolean).join(" · ")),
        ]),
      );
      list.append(card);
    });
  }

  function slotBlock(course, kind, label, count) {
    const wrap = el("div", "uni-course-slot");
    wrap.append(
      el("span", "uni-course-slot-label", label),
      el("strong", "", String(count)),
    );
    const mats = ((course.materials || {})[kind]) || [];
    if (mats.length) {
      mats.slice(0, 3).forEach((mat) => {
        const link = el("a", "uni-course-file", mat.title || mat.file_url || "Dosya");
        link.href = mat.file_url || "#";
        link.target = "_blank";
        link.rel = "noopener";
        wrap.append(link);
      });
    } else {
      wrap.append(el("em", "uni-course-empty", "Henüz dosya yok — yükleyebilirsiniz"));
    }
    const upload = el("button", "uni-btn", "Yükle");
    upload.type = "button";
    upload.addEventListener("click", () => {
      if (!state.selectedProf) return;
      const form = $("uni-upload-form");
      if (form) {
        const courseInput = form.querySelector("[name=course_name]");
        const typeInput = form.querySelector("[name=material_type]");
        if (courseInput) courseInput.value = course.course_name || "";
        if (typeInput) typeInput.value = kind;
      }
      openUploadModal(true);
    });
    wrap.append(upload);
    return wrap;
  }

  function openUploadModal(open) {
    const modal = $("uni-upload-modal");
    if (!modal) return;
    modal.hidden = !open;
    modal.classList.toggle("hidden", !open);
  }

  async function submitUpload(event) {
    event.preventDefault();
    if (!state.selectedProf) return toast("Önce bir hoca seçin.", "error");
    const form = event.target;
    const data = new FormData(form);
    const file = data.get("file");
    if (!file || !file.size) return toast("Dosya seçin.", "error");
    const btn = form.querySelector("[type=submit]");
    if (btn) btn.disabled = true;
    try {
      await api("/api/professors/" + encodeURIComponent(state.selectedProf.id) + "/materials", {
        method: "POST",
        body: data,
      });
      toast("Materyal yüklendi.");
      openUploadModal(false);
      form.reset();
      await loadMaterials();
      await loadProfessors({ reset: true });
    } catch (error) {
      toast(error.message || String(error), "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function syncKbu() {
    const btn = $("uni-sync-btn");
    if (btn) btn.disabled = true;
    setStatus("Kayıtlı kadro yerleştiriliyor…");
    try {
      // Canlı tarama yok — sadece seed.
      await api("/api/universities/" + encodeURIComponent(SLUG) + "/sync", { method: "POST" });
      // Seed senkronu hızlı bitsin; 1 sn sonra yenile.
      await new Promise((r) => setTimeout(r, 1200));
      await loadCatalog();
      toast("Kadro yerleştirildi.");
      setStatus("");
    } catch (error) {
      toast(error.message || String(error), "error");
      setStatus(error.message || String(error));
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function bind() {
    const rail = $("mode-universities");
    if (rail) rail.addEventListener("click", openView);
    const sync = $("uni-sync-btn");
    if (sync) {
      sync.textContent = "Kadroyu Yerleştir";
      sync.addEventListener("click", syncKbu);
    }
    const dept = $("uni-dept-filter");
    if (dept) dept.addEventListener("change", () => {
      state.selectedDept = dept.value;
      loadProfessors({ reset: true }).catch((error) => toast(error.message || String(error), "error"));
    });
    const search = $("uni-search");
    if (search) {
      let timer = 0;
      search.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          state.query = search.value.trim();
          loadProfessors({ reset: true }).catch((error) => toast(error.message || String(error), "error"));
        }, 220);
      });
    }
    document.querySelectorAll(".uni-mat-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.matTab = btn.dataset.matTab || "all";
        document.querySelectorAll(".uni-mat-tab").forEach((node) => node.classList.toggle("is-on", node === btn));
        loadMaterials().catch((error) => toast(error.message || String(error), "error"));
      });
    });
    const uploadOpen = $("uni-upload-open");
    if (uploadOpen) uploadOpen.addEventListener("click", () => {
      if (!state.selectedProf) return toast("Önce bir hoca seçin.", "error");
      openUploadModal(true);
    });
    const uploadClose = $("uni-upload-close");
    if (uploadClose) uploadClose.addEventListener("click", () => openUploadModal(false));
    const uploadForm = $("uni-upload-form");
    if (uploadForm) uploadForm.addEventListener("submit", submitUpload);
    const archiveClose = $("uni-archive-close");
    if (archiveClose) archiveClose.addEventListener("click", () => {
      const panel = $("uni-archive");
      if (panel) panel.hidden = true;
      state.selectedProf = null;
    });
    const navHome = $("uni-nav-home");
    if (navHome) navHome.addEventListener("click", openView);
  }

  bind();
  window.bcdUniversities = { open: openView, reload: loadCatalog };
})();
