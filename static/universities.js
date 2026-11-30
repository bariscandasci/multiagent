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
    matTab: "all",
    query: "",
    syncPoll: 0,
    syncing: false,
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
    const response = await fetch(path, init);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.detail || "İşlem yapılamadı.");
    return body;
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
    setStatus("Yükleniyor…");
    try {
      // Takılı sync varsa durumu netleştir.
      try {
        const sync = await api("/api/universities/" + encodeURIComponent(SLUG) + "/sync-status");
        if (sync.status === "running") watchSyncProgress(false);
        else if (sync.status === "done" || sync.status === "idle" || sync.status === "error") {
          state.syncing = false;
          stopSyncPoll();
        }
      } catch (_) { /* ignore */ }

      let detail = await api("/api/universities/" + encodeURIComponent(SLUG));
      const counts = detail.counts || {};
      // Boş VEYA eski 10/25 örnek kadro → gerçek taramayı zorla.
      // 3250'lik tekrarlı seed de stale sayılır (hedef ~800 tekil hoca).
      const profs = Number(counts.professors || 0);
      const deps = Number(counts.departments || 0);
      const looksStale =
        !(deps || profs)
        || (deps <= 12 && profs <= 30)
        || (profs >= 2000 && deps >= 150);
      if (looksStale && !state.syncing) {
        setStatus("KBÜ kadrosu düzenleniyor…");
        try {
          await api("/api/universities/" + encodeURIComponent(SLUG) + "/sync", { method: "POST" });
          watchSyncProgress(true);
        } catch (syncError) {
          setStatus(syncError.message || String(syncError));
        }
      }
      state.uni = detail.university;
      state.faculties = detail.faculties || [];
      paintHero(detail.counts || {});
      paintDeptFilter();
      state.offset = 0;
      await loadProfessors({ reset: true });
      if (!state.syncing) setStatus("");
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
      grid.append(el("div", "uni-empty", state.syncing
        ? "Kadro taranıyor; tamamlanınca hocalar burada listelenir."
        : "Bu filtrede hoca bulunamadı. Kadroyu güncellemeyi deneyin."));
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
        img.onerror = () => { face.textContent = initials(prof.full_name); img.remove(); };
        face.append(img);
      } else face.textContent = initials(prof.full_name);
      const counts = prof.material_counts || {};
      card.append(
        face,
        el("div", "uni-prof-body", [
          el("span", "uni-prof-title", prof.title || "Öğretim Üyesi"),
          el("strong", "", prof.full_name || "—"),
          el("span", "uni-prof-dept", prof.department_name || ""),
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
    if (sub) sub.textContent = [prof.title, prof.department_name].filter(Boolean).join(" · ");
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
    paintMaterials();
  }

  function paintMaterials() {
    const list = $("uni-mat-list");
    if (!list) return;
    list.replaceChildren();
    if (!state.materials.length) {
      list.append(el("div", "uni-empty", "Henüz materyal yok. İlk notu veya çıkmış soruyu yükleyin."));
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
      const actions = el("div", "uni-mat-actions");
      const down = el("a", "uni-btn", "İndir");
      down.href = mat.file_url || "#";
      down.target = "_blank";
      down.rel = "noopener";
      down.addEventListener("click", () => {
        api("/api/materials/" + encodeURIComponent(mat.id) + "/download", { method: "POST" }).catch(() => {});
      });
      const up = el("button", "uni-btn", "Faydalı (" + (mat.upvotes || 0) + ")");
      up.type = "button";
      up.addEventListener("click", async () => {
        try {
          const res = await api("/api/materials/" + encodeURIComponent(mat.id) + "/upvote", { method: "POST" });
          mat.upvotes = (res.material && res.material.upvotes) || mat.upvotes;
          up.textContent = "Faydalı (" + mat.upvotes + ")";
          toast("Oyunuz kaydedildi.");
        } catch (error) { toast(error.message || String(error), "error"); }
      });
      const ai = el("button", "uni-btn is-accent", "AI ile Özetle");
      ai.type = "button";
      ai.addEventListener("click", () => sendToAi(mat));
      actions.append(down, up, ai);
      card.append(actions);
      list.append(card);
    });
  }

  function sendToAi(mat) {
    const prompt = [
      "Şu akademik materyali özetle ve mümkünse soru çözümü öner:",
      "Başlık: " + (mat.title || ""),
      "Ders: " + (mat.course_name || ""),
      "Tür: " + typeLabel(mat.material_type),
      "Dönem: " + (mat.exam_term || "") + " " + (mat.academic_year || ""),
      "Dosya: " + (mat.file_url || ""),
    ].join("\n");
    if (window.showView) window.showView("command", "command");
    const input = document.getElementById("command-input") || document.querySelector("#view-command textarea, #chat-input, #agent-input");
    if (input) {
      input.value = prompt;
      input.focus();
      input.dispatchEvent(new Event("input"));
    }
    toast("Materyal AI komut merkezine aktarıldı.");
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

  function stopSyncPoll() {
    if (state.syncPoll) {
      clearInterval(state.syncPoll);
      state.syncPoll = 0;
    }
  }

  async function refreshSyncStatus() {
    const res = await api("/api/universities/" + encodeURIComponent(SLUG) + "/sync-status");
    const deps = res.departments || 0;
    const profs = res.professors || 0;
    const status = res.status || "idle";
    const msg = res.message || "";
    if (status === "running") {
      state.syncing = true;
      const started = Number(res.started_at || 0);
      const ageSec = started ? ((Date.now() / 1000) - started) : 0;
      // Eski takılı sync (Tekrarlar ayıklanıyor…) 25 sn sonra yeniden tetikle.
      if (ageSec > 25) {
        stopSyncPoll();
        state.syncing = false;
        setStatus("Senkron yeniden başlatılıyor…");
        try {
          await api("/api/universities/" + encodeURIComponent(SLUG) + "/sync", { method: "POST" });
          watchSyncProgress(true);
        } catch (error) {
          setStatus(error.message || String(error));
        }
        return "restart";
      }
      setStatus(msg || ("KBÜ kadrosu güncelleniyor: " + deps + " bölüm, " + profs + " hoca…"));
      return "running";
    }
    if (status === "done") {
      state.syncing = false;
      stopSyncPoll();
      const btn = $("uni-sync-btn");
      if (btn) btn.disabled = false;
      setStatus("Kadro güncellendi · " + deps + " bölüm / " + profs + " hoca");
      toast("Kadro güncellendi · " + profs + " hoca / " + deps + " bölüm");
      // loadCatalog döngüsünü kır: sadece veriyi yenile.
      try {
        const detail = await api("/api/universities/" + encodeURIComponent(SLUG));
        state.uni = detail.university;
        state.faculties = detail.faculties || [];
        paintHero(detail.counts || {});
        paintDeptFilter();
        state.offset = 0;
        await loadProfessors({ reset: true });
      } catch (_) { /* ignore */ }
      setTimeout(() => { if (!state.syncing) setStatus(""); }, 2500);
      return "done";
    }
    if (status === "error") {
      state.syncing = false;
      setStatus(res.error || res.message || "Tarama başarısız.");
      toast(res.error || res.message || "Tarama başarısız.", "error");
      stopSyncPoll();
      const btn = $("uni-sync-btn");
      if (btn) btn.disabled = false;
      return "error";
    }
    state.syncing = false;
    stopSyncPoll();
    return status;
  }

  function watchSyncProgress(force) {
    if (state.syncPoll && !force) return;
    stopSyncPoll();
    state.syncing = true;
    const btn = $("uni-sync-btn");
    if (btn) btn.disabled = true;
    refreshSyncStatus().catch(() => {});
    state.syncPoll = setInterval(() => {
      refreshSyncStatus().catch((error) => {
        setStatus(error.message || String(error));
      });
    }, 2000);
  }

  async function syncKbu() {
    const btn = $("uni-sync-btn");
    if (btn) btn.disabled = true;
    try {
      await api("/api/universities/" + encodeURIComponent(SLUG) + "/sync", { method: "POST" });
      setStatus("KBÜ kadrosu çekiliyor…");
      watchSyncProgress(true);
    } catch (error) {
      toast(error.message || String(error), "error");
      if (btn) btn.disabled = false;
    }
  }

  function bind() {
    const rail = $("mode-universities");
    if (rail) rail.addEventListener("click", openView);
    const sync = $("uni-sync-btn");
    if (sync) sync.addEventListener("click", syncKbu);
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
