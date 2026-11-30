(() => {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const fileInput = $("#file-input");
  const folderInput = $("#folder-input");
  const fileList = $("#file-list");
  const canvas = $("#gif-canvas");
  const ctx = canvas.getContext("2d", { alpha: true });
  const state = { files: [], activeId: null, frames: [], frame: 0, renderedFrame: -1, previousFrame: null, restoreFrame: null, frameCache: new Map(), frameCacheBytes: 0, playing: false, loop: true, speed: 1, timer: null, zoom: 1, fit: true, background: 0, toastTimer: null };
  const backgrounds = ["checker", "plain", "dark"];
  const frameCanvas = document.createElement("canvas");
  const frameContext = frameCanvas.getContext("2d");
  const zoomButton = $("#zoom-value");
  const zoomMenu = $("#zoom-menu");
  const zoomPicker = $("#zoom-picker");

  function closeZoomMenu(returnFocus) {
    if (zoomMenu.hidden) return;
    zoomMenu.hidden = true;
    zoomButton.setAttribute("aria-expanded", "false");
    if (returnFocus) zoomButton.focus();
  }

  const formatBytes = (size) => {
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(2)} MB`;
  };
  const getActive = () => state.files.find((item) => item.id === state.activeId);
  const notify = (message) => {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toast.classList.remove("show"), 2300);
  };
  const setStatus = (message) => { $("#status-message").textContent = message; };
  const escapeHtml = (value) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

  function renderList() {
    const query = $("#search-input").value.trim().toLowerCase();
    const filtered = state.files.filter((item) => item.file.name.toLowerCase().includes(query));
    $("#file-count").textContent = `${state.files.length} 個のファイル`;
    fileList.innerHTML = "";
    if (!filtered.length) {
      fileList.innerHTML = `<div class="empty-list">${state.files.length ? "一致するファイルがありません" : "ファイルを開くと<br>ここに表示されます"}</div>`;
      return;
    }
    for (const item of filtered) {
      const entry = document.createElement("button");
      entry.className = `file-entry${item.id === state.activeId ? " active" : ""}`;
      entry.type = "button";
      entry.setAttribute("aria-label", item.file.name);
      entry.innerHTML = `<span class="file-thumb"><img src="${item.url}" alt=""></span><span class="file-meta"><strong>${escapeHtml(item.file.name)}</strong><small>${formatBytes(item.file.size)}</small></span><span class="file-type">${item.file.type.includes("gif") || /\.gif$/i.test(item.file.name) ? "GIF" : "IMG"}</span>`;
      entry.addEventListener("click", () => selectFile(item.id));
      fileList.appendChild(entry);
    }
  }

  function setZoom(value) {
    const active = getActive();
    const image = $("#image-wrap");
    const target = active?.isGif ? canvas : $("#still-image");
    if (!active || image.hidden || target.hidden) return;

    const wrapRect = image.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const centerX = wrapRect.left + wrapRect.width / 2;
    const centerY = wrapRect.top + wrapRect.height / 2;
    const fractionX = targetRect.width > 0 ? (centerX - targetRect.left) / targetRect.width : 0.5;
    const fractionY = targetRect.height > 0 ? (centerY - targetRect.top) / targetRect.height : 0.5;

    state.zoom = Math.max(.01, Math.min(4, value));
    state.fit = false;
    applyZoom();

    const style = getComputedStyle(image);
    const paddingLeft = parseFloat(style.paddingLeft) || 0;
    const paddingTop = parseFloat(style.paddingTop) || 0;
    const newTargetRect = target.getBoundingClientRect();
    image.scrollLeft = Math.round(paddingLeft - wrapRect.width / 2 + fractionX * newTargetRect.width);
    image.scrollTop = Math.round(paddingTop - wrapRect.height / 2 + fractionY * newTargetRect.height);
  }
  function getFitScale(active, image) {
    const style = getComputedStyle(image);
    const bounds = image.getBoundingClientRect();
    const availableWidth = bounds.width - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth) - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const availableHeight = bounds.height - parseFloat(style.borderTopWidth) - parseFloat(style.borderBottomWidth) - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    if (availableWidth <= 0 || availableHeight <= 0) return state.zoom;
    return Math.min(1, availableWidth / active.width, availableHeight / active.height);
  }
  function applyZoom() {
    const image = $("#image-wrap");
    const active = getActive();
    if (!active || image.hidden) return;
    if (state.fit) {
      state.zoom = getFitScale(active, image);
      image.classList.remove("zoomed");
      image.scrollLeft = 0;
      image.scrollTop = 0;
      canvas.style.width = "";
      canvas.style.height = "";
      $("#still-image").style.width = "";
      $("#still-image").style.height = "";
      canvas.style.maxWidth = "";
      canvas.style.maxHeight = "";
      canvas.style.flex = "";
      $("#still-image").style.maxWidth = "";
      $("#still-image").style.maxHeight = "";
      $("#still-image").style.flex = "";
      $("#zoom-hud").textContent = "FIT";
      $("#zoom-value").textContent = `${Math.round(state.zoom * 100)}%`;
      return;
    }
    const scale = state.zoom;
    const width = Math.round(active.width * scale);
    const height = Math.round(active.height * scale);
    image.classList.add("zoomed");
    const target = active.isGif ? canvas : $("#still-image");
    target.style.width = `${width}px`;
    target.style.height = `${height}px`;
    target.style.maxWidth = "none";
    target.style.maxHeight = "none";
    target.style.flex = "none";
    $("#zoom-hud").textContent = `${Math.round(scale * 100)}%`;
    $("#zoom-value").textContent = `${Math.round(scale * 100)}%`;
  }
  function drawFrame(index) {
    if (!state.frames.length) return;
    state.frame = Math.max(0, Math.min(index, state.frames.length - 1));
    const frame = state.frames[state.frame];
    renderGifFrame(state.frame);
    $("#frame-slider").value = String(state.frame);
    $("#frame-slider").max = String(state.frames.length - 1);
    $("#frame-current").textContent = String(state.frame + 1);
    $("#frame-total").textContent = String(state.frames.length);
    $("#frame-hud").textContent = `FRAME ${String(state.frame + 1).padStart(2, "0")} / ${String(state.frames.length).padStart(2, "0")}`;
    if (state.playing) scheduleNext();
  }
  function stopPlayback() {
    state.playing = false;
    clearTimeout(state.timer);
    $("#play-button").textContent = "▶";
    $("#play-button").setAttribute("aria-label", "再生");
  }
  function scheduleNext() {
    clearTimeout(state.timer);
    if (!state.playing || state.frames.length < 2) return;
    const delay = Math.max(10, state.frames[state.frame].delay / state.speed);
    state.timer = setTimeout(() => {
      if (state.frame + 1 >= state.frames.length) {
        if (!state.loop) { stopPlayback(); return; }
        drawFrame(0);
      } else drawFrame(state.frame + 1);
    }, delay);
  }
  function togglePlayback() {
    if (!state.frames.length || state.frames.length < 2) return;
    state.playing = !state.playing;
    $("#play-button").textContent = state.playing ? "Ⅱ" : "▶";
    $("#play-button").setAttribute("aria-label", state.playing ? "一時停止" : "再生");
    if (state.playing) scheduleNext();
    else clearTimeout(state.timer);
  }
  function startPlayback() {
    if (!state.frames.length || state.frames.length < 2) return;
    state.playing = true;
    $("#play-button").textContent = "Ⅱ";
    $("#play-button").setAttribute("aria-label", "一時停止");
    scheduleNext();
  }

  function readGif(bytes) {
    let offset = 0;
    const readByte = () => bytes[offset++];
    const readWord = () => { const value = bytes[offset] | (bytes[offset + 1] << 8); offset += 2; return value; };
    const readColorTable = (count) => {
      const table = new Uint8Array(count * 3);
      table.set(bytes.subarray(offset, offset + count * 3));
      offset += count * 3;
      return table;
    };
    const readSubBlocks = () => {
      const chunks = [];
      let total = 0;
      while (offset < bytes.length) {
        const length = readByte();
        if (length === 0) break;
        if (offset + length > bytes.length) throw new Error("GIFデータが途中で終わっています");
        chunks.push(bytes.subarray(offset, offset + length));
        total += length;
        offset += length;
      }
      const output = new Uint8Array(total);
      let cursor = 0;
      for (const chunk of chunks) { output.set(chunk, cursor); cursor += chunk.length; }
      return output;
    };
    const signature = String.fromCharCode(...bytes.subarray(0, 6));
    if (signature !== "GIF87a" && signature !== "GIF89a") throw new Error("有効なGIFファイルではありません");
    offset = 6;
    const width = readWord();
    const height = readWord();
    if (!width || !height || width * height > 40000000) throw new Error("画像サイズが大きすぎるか、無効です");
    const packed = readByte();
    const backgroundIndex = readByte();
    readByte();
    const globalPalette = packed & 0x80 ? readColorTable(1 << ((packed & 7) + 1)) : null;
    const frames = [];
    let control = { delay: 100, disposal: 0, transparent: null };
    while (offset < bytes.length) {
      const marker = readByte();
      if (marker === 0x3b) break;
      if (marker === 0x21) {
        const label = readByte();
        if (label === 0xf9) {
            const blockSize = readByte();
            if (blockSize < 4 || offset + blockSize >= bytes.length) throw new Error("GIF制御情報が不正です");
            const flags = readByte();
            const delay = readWord() * 10;
            const transparentIndex = readByte();
            offset += blockSize - 4;
            readByte();
            control = { delay: delay || 100, disposal: (flags >> 2) & 7, transparent: flags & 1 ? transparentIndex : null };
        } else if (label === 0xff) {
          const blockSize = readByte();
          offset += blockSize;
          readSubBlocks();
        } else readSubBlocks();
      } else if (marker === 0x2c) {
        const left = readWord();
        const top = readWord();
        const frameWidth = readWord();
        const frameHeight = readWord();
        const imageFlags = readByte();
        const palette = imageFlags & 0x80 ? readColorTable(1 << ((imageFlags & 7) + 1)) : globalPalette;
        const minimumCodeSize = readByte();
        const compressed = readSubBlocks();
        if (!palette || !frameWidth || !frameHeight || frameWidth * frameHeight > 40000000) throw new Error("GIFフレームの形式が不正です");
        frames.push({ left, top, width: frameWidth, height: frameHeight, interlaced: Boolean(imageFlags & 0x40), palette, transparent: control.transparent, disposal: control.disposal, delay: Math.max(10, control.delay), minimumCodeSize, compressed });
        control = { delay: 100, disposal: 0, transparent: null };
      } else throw new Error("GIFのデータ構造を読み取れません");
      if (frames.length > 20000) throw new Error("フレーム数が多すぎます（上限: 20000）");
    }
    if (!frames.length) throw new Error("GIFにフレームがありません");
    return { width, height, backgroundIndex, globalPalette, frames };
  }

  function decodeLzw(data, minimumCodeSize, expected) {
    if (minimumCodeSize < 2 || minimumCodeSize > 8) throw new Error("GIFの圧縮情報が不正です");
    const clearCode = 1 << minimumCodeSize;
    const endCode = clearCode + 1;
    let codeSize = minimumCodeSize + 1;
    let nextCode = endCode + 1;
    let dictionary = [];
    const reset = () => {
      dictionary = [];
      for (let index = 0; index < clearCode; index++) dictionary[index] = [index];
      dictionary[clearCode] = [];
      dictionary[endCode] = [];
      codeSize = minimumCodeSize + 1;
      nextCode = endCode + 1;
    };
    reset();
    let bitOffset = 0;
    const output = new Uint8Array(expected);
    let out = 0;
    let previous = null;
    while (bitOffset + codeSize <= data.length * 8 && out < expected) {
      let code = 0;
      for (let bit = 0; bit < codeSize; bit++) code |= ((data[(bitOffset + bit) >> 3] >> ((bitOffset + bit) & 7)) & 1) << bit;
      bitOffset += codeSize;
      if (code === clearCode) { reset(); previous = null; continue; }
      if (code === endCode) break;
      let entry;
      if (code < nextCode && dictionary[code]) entry = dictionary[code];
      else if (code === nextCode && previous) entry = previous.concat(previous[0]);
      else throw new Error("GIFフレームの圧縮データが不正です");
      for (const value of entry) {
        if (out >= expected) break;
        output[out++] = value;
      }
      if (previous && nextCode < 4096) {
        dictionary[nextCode++] = previous.concat(entry[0]);
        if (nextCode === (1 << codeSize) && codeSize < 12) codeSize++;
      }
      previous = entry;
    }
    if (out < expected) throw new Error("GIFフレームを完全に展開できません");
    return output;
  }

  function clearFrameCache() {
    state.frameCache.clear();
    state.frameCacheBytes = 0;
  }

  function cacheFrame(index, restore) {
    if (state.frameCache.has(index)) return;
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const bytes = image.data.byteLength;
    const maxCacheBytes = 128 * 1024 * 1024;

    while (state.frameCache.size && state.frameCacheBytes + bytes > maxCacheBytes) {
      const oldestIndex = state.frameCache.keys().next().value;
      const oldest = state.frameCache.get(oldestIndex);
      state.frameCacheBytes -= oldest.image.data.byteLength;
      state.frameCache.delete(oldestIndex);
    }

    if (bytes <= maxCacheBytes) {
      state.frameCache.set(index, { image, restore });
      state.frameCacheBytes += bytes;
    }
  }

  function renderGifFrame(targetIndex) {
    const cached = state.frameCache.get(targetIndex);
    if (cached) {
      ctx.putImageData(cached.image, 0, 0);
      state.renderedFrame = targetIndex;
      state.previousFrame = state.frames[targetIndex];
      state.restoreFrame = cached.restore;
      return;
    }

    if (targetIndex !== state.renderedFrame + 1) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      state.renderedFrame = -1;
      state.previousFrame = null;
      state.restoreFrame = null;
    }

    while (state.renderedFrame < targetIndex) {
      if (state.previousFrame) {
        if (state.previousFrame.disposal === 2) {
          ctx.clearRect(state.previousFrame.left, state.previousFrame.top, state.previousFrame.width, state.previousFrame.height);
        } else if (state.previousFrame.disposal === 3 && state.restoreFrame) {
          ctx.putImageData(state.restoreFrame, 0, 0);
        }
      }

      const frame = state.frames[state.renderedFrame + 1];
      const restore = frame.disposal === 3 ? ctx.getImageData(0, 0, canvas.width, canvas.height) : null;
      const indices = decodeLzw(frame.compressed, frame.minimumCodeSize, frame.width * frame.height);
      const pixels = new Uint8ClampedArray(frame.width * frame.height * 4);
      const rows = [];
      if (frame.interlaced) {
        for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) {
          for (let row = start; row < frame.height; row += step) rows.push(row);
        }
      } else {
        for (let row = 0; row < frame.height; row++) rows.push(row);
      }

      let index = 0;
      for (const row of rows) {
        for (let x = 0; x < frame.width; x++, index++) {
          const colorIndex = indices[index];
          if (colorIndex === frame.transparent) continue;
          const pixel = (row * frame.width + x) * 4;
          const color = colorIndex * 3;
          pixels[pixel] = frame.palette[color];
          pixels[pixel + 1] = frame.palette[color + 1];
          pixels[pixel + 2] = frame.palette[color + 2];
          pixels[pixel + 3] = 255;
        }
      }

      if (frameCanvas.width !== frame.width || frameCanvas.height !== frame.height) {
        frameCanvas.width = frame.width;
        frameCanvas.height = frame.height;
      }
      frameContext.putImageData(new ImageData(pixels, frame.width, frame.height), 0, 0);
      ctx.drawImage(frameCanvas, frame.left, frame.top);
      state.previousFrame = frame;
      state.restoreFrame = restore;
      state.renderedFrame++;
      cacheFrame(state.renderedFrame, restore);
    }
  }

  function resetGifRenderer() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    state.renderedFrame = -1;
    state.previousFrame = null;
    state.restoreFrame = null;
    clearFrameCache();
  }

  function decodeGif(parsed) {
    const { width, height } = parsed;
    canvas.width = width;
    canvas.height = height;
    state.frames = parsed.frames;
    resetGifRenderer();
  }

  async function selectFile(id) {
    const item = state.files.find((candidate) => candidate.id === id);
    if (!item) return;
    stopPlayback();
    state.activeId = id;
    state.frame = 0;
    state.frames = [];
    state.renderedFrame = -1;
    state.previousFrame = null;
    state.restoreFrame = null;
    clearFrameCache();
    renderList();
    $("#current-name").textContent = item.file.name;
    $("#zoom-value").textContent = "—";
    $("#zoom-value").disabled = true;
    closeZoomMenu(false);
    $("#image-wrap").hidden = false;
    $("#empty-state").hidden = true;
    $("#stage-hud").hidden = false;
    $("#player-bar").hidden = true;
    $("#details-panel").hidden = false;
    $("#download-button").disabled = false;
    $("#save-frame-button").disabled = true;
    $("#copy-name-button").disabled = false;
    $("#fullscreen-button").disabled = false;
    $("#still-image").hidden = true;
    canvas.hidden = true;
    state.fit = true;
    state.zoom = 1;
    if (/\.gif$/i.test(item.file.name) || item.file.type === "image/gif") {
      item.isGif = true;
      try {
        setStatus("GIFを解析しています...");
        const buffer = await item.file.arrayBuffer();
        if (state.activeId !== id) return;
        const parsed = readGif(new Uint8Array(buffer));
        item.width = parsed.width;
        item.height = parsed.height;
        decodeGif(parsed);
        canvas.hidden = false;
        $("#player-bar").hidden = false;
        $("#frame-slider").max = String(state.frames.length - 1);
        $("#detail-frames").textContent = String(state.frames.length);
        const duration = state.frames.reduce((sum, frame) => sum + frame.delay, 0);
        $("#detail-duration").textContent = `${(duration / 1000).toFixed(2)} s`;
        drawFrame(0);
        startPlayback();
        $("#save-frame-button").disabled = false;
        setStatus(`${item.file.name} を読み込みました`);
      } catch (error) {
        state.frames = [];
        state.renderedFrame = -1;
        state.previousFrame = null;
        state.restoreFrame = null;
        canvas.hidden = true;
        $("#image-wrap").hidden = true;
        $("#empty-state").hidden = false;
        $("#empty-state h2").textContent = "GIFを読み込めません";
        $("#empty-state p").textContent = error.message || "ファイル形式を確認してください。";
        $("#stage-hud").hidden = true;
        $("#player-bar").hidden = true;
        $("#details-panel").hidden = true;
        $("#save-frame-button").disabled = true;
        setStatus("GIFの読み込みに失敗しました");
        notify(error.message || "GIFを読み込めませんでした");
        return;
      }
    } else {
      state.frames = [];
      item.isGif = false;
      const image = $("#still-image");
      image.src = item.url;
      image.hidden = false;
      const loaded = await new Promise((resolve) => {
        if (image.complete && image.naturalWidth) resolve(true);
        else {
          image.onload = () => resolve(true);
          image.onerror = () => resolve(false);
        }
      });
      if (state.activeId !== id) return;
      if (!loaded) {
        image.hidden = true;
        $("#empty-state").hidden = false;
        $("#empty-state h2").textContent = "画像を読み込めません";
        $("#empty-state p").textContent = "この形式はブラウザーで表示できないか、ファイルが破損しています。";
        $("#stage-hud").hidden = true;
        $("#details-panel").hidden = true;
        $("#save-frame-button").disabled = true;
        setStatus("画像の読み込みに失敗しました");
        notify("画像を読み込めませんでした");
        return;
      }
      item.width = image.naturalWidth;
      item.height = image.naturalHeight;
      $("#frame-hud").textContent = "STILL IMAGE";
      $("#frame-current").textContent = "1";
      $("#frame-total").textContent = "1";
      $("#detail-frames").textContent = "1";
      $("#detail-duration").textContent = "—";
      setStatus(`${item.file.name} を読み込みました`);
    }
    $("#detail-dimensions").textContent = `${item.width} × ${item.height}`;
    $("#detail-format").textContent = item.file.type.split("/")[1]?.toUpperCase() || item.file.name.split(".").pop().toUpperCase();
    $("#detail-size").textContent = formatBytes(item.file.size);
    applyZoom();
    $("#zoom-value").disabled = false;
  }

  function addFiles(fileCollection) {
    const accepted = Array.from(fileCollection).filter((file) => file.type.startsWith("image/") || /\.(gif|png|jpe?g|webp|bmp|avif)$/i.test(file.name));
    if (!accepted.length) { notify("対応している画像ファイルが見つかりません"); return; }
    let lastId = null;
    for (const file of accepted) {
      const relativePath = file.webkitRelativePath || file.name;
      const existing = state.files.find((item) => (item.file.webkitRelativePath || item.file.name) === relativePath && item.file.size === file.size && item.file.lastModified === file.lastModified);
      if (existing) { lastId = existing.id; continue; }
      const item = { id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`, file, url: URL.createObjectURL(file), width: 0, height: 0, isGif: false };
      state.files.push(item);
      lastId = item.id;
    }
    renderList();
    if (lastId) selectFile(lastId);
    if (accepted.length > 1) notify(`${accepted.length} 個のファイルを追加しました`);
  }

  function stepFrame(direction) {
    if (!state.frames.length) return;
    stopPlayback();
    const next = state.frame + direction;
    if (next < 0) drawFrame(state.loop ? state.frames.length - 1 : 0);
    else if (next >= state.frames.length) drawFrame(state.loop ? 0 : state.frames.length - 1);
    else drawFrame(next);
  }

  $("#open-button").addEventListener("click", () => fileInput.click());
  $("#sidebar-add").addEventListener("click", (event) => (event.shiftKey ? folderInput : fileInput).click());
  $("#empty-open-button").addEventListener("click", () => fileInput.click());
  $("#clear-button").addEventListener("click", () => {
    stopPlayback();
    for (const item of state.files) URL.revokeObjectURL(item.url);
    state.files = [];
    state.activeId = null;
    state.frames = [];
    state.renderedFrame = -1;
    state.previousFrame = null;
    state.restoreFrame = null;
    clearFrameCache();
    state.fit = true;
    state.zoom = 1;
    $("#image-wrap").hidden = true;
    $("#empty-state").hidden = false;
    $("#empty-state h2").textContent = "GIFに、動きを。";
    $("#empty-state p").textContent = "アニメーションGIFを開いて、フレームごとに確認・操作できます。";
    $("#stage-hud").hidden = true;
    $("#player-bar").hidden = true;
    $("#details-panel").hidden = true;
    $("#download-button").disabled = true;
    $("#save-frame-button").disabled = true;
    $("#copy-name-button").disabled = true;
    $("#fullscreen-button").disabled = true;
    $("#zoom-value").disabled = true;
    $("#current-name").textContent = "プレビュー";
    $("#zoom-value").textContent = "—";
    setStatus("準備完了 — ファイルを開くかドロップしてください");
    renderList();
  });
  fileInput.addEventListener("change", (event) => { addFiles(event.target.files); fileInput.value = ""; });
  folderInput.addEventListener("change", (event) => { addFiles(event.target.files); folderInput.value = ""; });
  $("#search-input").addEventListener("input", renderList);
  $("#play-button").addEventListener("click", togglePlayback);
  $("#previous-button").addEventListener("click", () => stepFrame(-1));
  $("#next-button").addEventListener("click", () => stepFrame(1));
  $("#frame-slider").addEventListener("input", (event) => { stopPlayback(); drawFrame(Number(event.target.value)); });
  zoomButton.addEventListener("click", () => {
    const opening = zoomMenu.hidden;
    zoomMenu.hidden = !opening;
    zoomButton.setAttribute("aria-expanded", String(opening));
    if (opening) zoomMenu.querySelector("button").focus();
  });
  zoomMenu.querySelectorAll("[data-zoom]").forEach((option) => {
    option.addEventListener("click", () => {
      setZoom(Number(option.dataset.zoom));
      closeZoomMenu(true);
    });
  });
  document.addEventListener("click", (event) => {
    if (!zoomPicker.contains(event.target)) closeZoomMenu(false);
  });
  $("#loop-button").addEventListener("click", () => {
    state.loop = !state.loop;
    $("#loop-button").classList.toggle("active", state.loop);
    $("#loop-button").setAttribute("aria-label", state.loop ? "ループ再生を解除" : "ループ再生");
  });
  $("#speed-select").addEventListener("change", (event) => { state.speed = Number(event.target.value); if (state.playing) scheduleNext(); });
  $("#zoom-in-button").addEventListener("click", () => setZoom(state.zoom * 1.2));
  $("#zoom-out-button").addEventListener("click", () => setZoom(state.zoom / 1.2));
  $("#fit-button").addEventListener("click", () => { state.fit = true; applyZoom(); });
  $("#background-button").addEventListener("click", () => {
    state.background = (state.background + 1) % backgrounds.length;
    const stage = $("#viewer-stage");
    stage.classList.remove("checker", "plain", "dark");
    stage.classList.add(backgrounds[state.background]);
    $("#background-button").title = `背景: ${["チェッカー", "ライト", "ダーク"][state.background]} (クリックで切替)`;
  });
  $("#theme-button").addEventListener("click", () => document.body.classList.toggle("light-theme"));
  $("#fullscreen-button").addEventListener("click", async () => {
    const stage = $("#viewer-stage");
    try {
      if (!document.fullscreenElement) await stage.requestFullscreen();
      else await document.exitFullscreen();
    } catch { notify("全画面表示を開始できませんでした"); }
  });
  $("#download-button").addEventListener("click", () => {
    const item = getActive();
    if (!item) return;
    const link = document.createElement("a");
    link.href = item.url;
    link.download = item.file.name;
    link.click();
  });
  $("#save-frame-button").addEventListener("click", () => {
    const item = getActive();
    if (!item || !item.isGif || !state.frames.length) return;
    const frameNumber = state.frame + 1;
    const baseName = item.file.name.replace(/\.[^.]+$/, "") || "frame";
    canvas.toBlob((blob) => {
      if (!blob) {
        notify("コマをPNGに書き出せませんでした");
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${baseName}_frame_${String(frameNumber).padStart(4, "0")}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify(`コマ ${frameNumber} をPNGで保存しました`);
    }, "image/png");
  });
  $("#copy-name-button").addEventListener("click", async () => {
    const item = getActive();
    if (!item) return;
    try { await navigator.clipboard.writeText(item.file.name); notify("ファイル名をコピーしました"); }
    catch { notify("クリップボードにコピーできませんでした"); }
  });
  document.addEventListener("keydown", (event) => {
    if (event.target.matches("input,select,textarea") || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Escape" && !zoomMenu.hidden) closeZoomMenu(true);
    else if (event.code === "Space") { event.preventDefault(); togglePlayback(); }
    else if (event.key === "ArrowRight") stepFrame(1);
    else if (event.key === "ArrowLeft") stepFrame(-1);
    else if (event.key.toLowerCase() === "f" && !$("#fullscreen-button").disabled) $("#fullscreen-button").click();
    else if (event.key === "+" || event.key === "=") setZoom(state.zoom * 1.2);
    else if (event.key === "-") setZoom(state.zoom / 1.2);
    else if (event.key === "0") { state.fit = true; applyZoom(); }
    else if (event.key === "/") { event.preventDefault(); $("#search-input").focus(); }
  });
  const stage = $("#viewer-stage");
  stage.addEventListener("dragenter", (event) => { event.preventDefault(); $("#drop-overlay").classList.add("visible"); });
  stage.addEventListener("dragover", (event) => event.preventDefault());
  stage.addEventListener("dragleave", (event) => { if (!stage.contains(event.relatedTarget)) $("#drop-overlay").classList.remove("visible"); });
  stage.addEventListener("drop", (event) => { event.preventDefault(); $("#drop-overlay").classList.remove("visible"); addFiles(event.dataTransfer.files); });
  document.addEventListener("dragover", (event) => event.preventDefault());
  document.addEventListener("drop", (event) => event.preventDefault());
  window.addEventListener("resize", () => { if (state.fit) applyZoom(); });
  window.addEventListener("beforeunload", () => state.files.forEach((item) => URL.revokeObjectURL(item.url)));
  renderList();
})();
