document.addEventListener('DOMContentLoaded', () => {
  const state = {
    file: null,
    isVideo: false,
    originalBuffer: null,
    processedBuffer: null,
    processedUrl: null,
    originalUrl: null,
    activeTool: 'Music Remover',
    cancelled: false
  };

  const $ = id => document.getElementById(id);

  // Navigation
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const view = btn.dataset.view;
      if (btn.dataset.tool) {
        state.activeTool = btn.dataset.tool;
        $('toolSelect').value = state.activeTool;
      }
      document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
      $('view-' + view).classList.add('active');
      if (view === 'projects') loadProjects();
    });
  });

  function setStage(stage) {
    $('stageBadge').textContent = stage;
  }

  // Upload Handling
  const dz = $('dropzone');
  const fi = $('fileInput');
  dz.addEventListener('click', () => fi.click());
  dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('drag'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
  dz.addEventListener('drop', e => {
    e.preventDefault(); dz.classList.remove('drag');
    if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
  });
  fi.addEventListener('change', e => { if (e.target.files[0]) handleFile(e.target.files[0]); });

  async function handleFile(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    if (!window.CW_CONFIG.SUPPORTED_EXT.includes(ext)) {
      return window.CW_API.toast(`Unsupported format .${ext}`, true);
    }
    if (file.size > window.CW_CONFIG.MAX_FILE_MB * 1024 * 1024) {
      return window.CW_API.toast(`File exceeds ${window.CW_CONFIG.MAX_FILE_MB} MB limit.`, true);
    }

    setStage('Uploading');
    state.file = file;
    state.isVideo = ext === 'mp4';
    if (state.originalUrl) URL.revokeObjectURL(state.originalUrl);
    state.originalUrl = URL.createObjectURL(file);

    $('fileMeta').textContent = `${file.name} • ${(file.size / 1048576).toFixed(2)} MB • ${ext.toUpperCase()}`;
    $('videoOriginal').src = state.originalUrl;
    $('videoProcessed').src = state.originalUrl;
    $('audioOriginal').src = state.originalUrl;
    $('clearFileBtn').disabled = false;

    try {
      setStage('Extracting Audio');
      state.originalBuffer = await window.CW_ENGINE.decodeFile(file);
      $('fileMeta').textContent += ` • ${state.originalBuffer.duration.toFixed(1)}s`;
      $('trimEnd').value = state.originalBuffer.duration.toFixed(1);
      $('trimEnd').max = state.originalBuffer.duration.toFixed(1);
      window.CW_ENGINE.drawWaveform($('waveBefore'), state.originalBuffer, '#38bdf8');
      $('processBtn').disabled = false;
      setStage('Ready');
      window.CW_API.toast('Media loaded and decoded successfully.');
    } catch {
      setStage('Error');
      window.CW_API.toast('Could not decode audio track (file may be corrupted or unsupported codec).', true);
    }
  }

  $('clearFileBtn').addEventListener('click', () => {
    state.file = null; state.originalBuffer = null; state.processedBuffer = null;
    $('fileMeta').textContent = 'No file loaded';
    $('processBtn').disabled = true; $('downloadWavBtn').disabled = true;
    setStage('Idle');
  });

  // Processing
  $('processBtn').addEventListener('click', async () => {
    if (!state.originalBuffer) return;
    state.cancelled = false;
    $('processBtn').disabled = true;
    $('cancelBtn').disabled = false;

    try {
      const opts = {
        tool: $('toolSelect').value,
        qualityMode: $('qualityMode').value,
        speechProtect: $('speechProtect').checked,
        noiseStrength: Number($('noiseStrength').value),
        eqBass: Number($('eqBass').value),
        eqMid: Number($('eqMid').value),
        eqTreble: Number($('eqTreble').value),
        compress: $('compressToggle').checked,
        normalize: $('normalizeToggle').checked,
        gainDb: Number($('gainDb').value),
        fadeIn: Number($('fadeIn').value),
        fadeOut: Number($('fadeOut').value),
        trimStart: Number($('trimStart').value),
        trimEnd: Number($('trimEnd').value)
      };

      const result = await window.CW_ENGINE.process(state.originalBuffer, opts, setStage);
      if (state.cancelled) { setStage('Cancelled'); return; }

      state.processedBuffer = result;
      window.CW_ENGINE.drawWaveform($('waveAfter'), result, '#a78bfa');

      setStage('Preparing Export');
      const wavBlob = window.CW_ENGINE.encodeWAV(result, $('exportRate').value, $('exportChannels').value === 'mono');
      if (state.processedUrl) URL.revokeObjectURL(state.processedUrl);
      state.processedUrl = URL.createObjectURL(wavBlob);
      $('audioProcessed').src = state.processedUrl;
      $('downloadWavBtn').disabled = false;

      // Sync video + processed audio preview
      $('videoProcessed').muted = true;
      $('videoProcessed').onplay = () => { $('audioProcessed').currentTime = $('videoProcessed').currentTime; $('audioProcessed').play(); };
      $('videoProcessed').onpause = () => $('audioProcessed').pause();
      $('videoProcessed').onseeked = () => { $('audioProcessed').currentTime = $('videoProcessed').currentTime; };

      setStage('Completed');
      window.CW_API.toast('Processing complete! Compare Before & After below.');

      await window.CW_API.call({
        action: 'saveProject',
        project: {
          name: state.file.name,
          format: state.file.name.split('.').pop().toUpperCase(),
          sizeBytes: state.file.size,
          durationSec: result.duration.toFixed(1),
          tool: opts.tool,
          mode: opts.qualityMode,
          status: 'Completed'
        }
      });
    } catch (err) {
      setStage('Error');
      window.CW_API.toast('Processing failed: ' + err.message, true);
    } finally {
      $('processBtn').disabled = false;
      $('cancelBtn').disabled = true;
    }
  });

  $('cancelBtn').addEventListener('click', () => { state.cancelled = true; setStage('Cancelled'); });

  // Download WAV
  $('downloadWavBtn').addEventListener('click', () => {
    if (!state.processedUrl) return;
    const a = document.createElement('a');
    a.href = state.processedUrl;
    a.download = `CLEARWAVE_${(state.file?.name || 'output').replace(/\.[^.]+$/, '')}.wav`;
    a.click();
  });

  // Project History
  async function loadProjects() {
    const res = await window.CW_API.call({ action: 'listProjects' });
    const body = $('projectsBody');
    const list = res.projects || [];
    if (!list.length) {
      body.innerHTML = '<tr><td colspan="5" style="color:var(--muted);">No saved projects yet.</td></tr>';
      return;
    }
    body.innerHTML = list.map(p => `
      <tr>
        <td><strong>${p.name}</strong><br><small style="color:var(--muted);">${new Date(p.createdAt).toLocaleString()}</small></td>
        <td>${p.tool}</td>
        <td>${p.mode}</td>
        <td>${p.status}</td>
        <td><button class="btn btn-danger" data-del="${p.id}">Delete</button></td>
      </tr>
    `).join('');
    body.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await window.CW_API.call({ action: 'deleteProject', id: btn.dataset.del });
        loadProjects();
        window.CW_API.toast('Project deleted.');
      });
    });
  }
});
