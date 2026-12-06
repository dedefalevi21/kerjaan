
const fileInput = document.getElementById('fileInput');
const uploadArea = document.getElementById('uploadArea');
const previewImg = document.getElementById('imgPreview');
const status = document.getElementById('status');
const btnReOcr = document.getElementById('btnReOcr');
const langSelect = document.getElementById('langSelect');
const tableBody = document.getElementById('tableBody');
const downloadBox = document.getElementById('downloadBox');

// Handle file input change (for both upload area click and direct file selection)
fileInput.addEventListener('change', (e) => {
  handleFiles(e.target.files);
});

// Drag & drop support
uploadArea.addEventListener('dragover', (e) => {
  e.preventDefault();
  uploadArea.style.borderColor = '#1e3a8a';
  uploadArea.style.background = '#eef2ff';
});
uploadArea.addEventListener('dragleave', (e) => {
  e.preventDefault();
  uploadArea.style.borderColor = '#cbd5e1';
  uploadArea.style.background = '#f8fafc';
});
uploadArea.addEventListener('drop', (e) => {
  e.preventDefault();
  uploadArea.style.borderColor = '#cbd5e1';
  uploadArea.style.background = '#f8fafc';
  handleFiles(e.dataTransfer.files);
});

let currentImage = null;
let tesseractWorker = null;
let originalOcrWords = []; // {text, bbox:[x0,y0,x1,y1]}
let cameraStream = null;
let currentCameraFacing = 'environment'; // 'environment' = rear, 'user' = front

const COLUMNS = ['NO','Nama Barang','Qty','Satuan','Stock Awal','Masuk','Stock Akhir','Keterangan'];

function setStatus(msg, loading=false) {
  status.innerHTML = loading ? '<span class="spinner"></span>'+msg : msg;
}

// ---------- Camera Functions ----------
async function startCamera() {
  try {
    setStatus('Meminta izin kamera...', true);
    if (cameraStream) {
      cameraStream.getTracks().forEach(t => t.stop());
    }
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: currentCameraFacing, width: { ideal: 1920 }, height: { ideal: 1080 } }
    });
    const video = document.getElementById('cameraVideo');
    video.srcObject = cameraStream;
    document.getElementById('cameraSection').style.display = 'block';
    document.getElementById('btnStartCamera').style.display = 'none';
    setStatus('Kamera aktif. Arahkan ke buku stok, lalu klik "Ambil Foto".');
  } catch (err) {
    console.error(err);
    setStatus('Gagal membuka kamera: ' + err.message + '. Gunakan "Pilih dari Galeri" sebagai alternatif.');
    alert('Tidak bisa akses kamera: ' + err.message + '\n\nPastikan:\n- Menggunakan HTTPS atau localhost\n- Memberikan izin kamera di browser\n- Perangkat memiliki kamera');
  }
}

function stopCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach(t => t.stop());
    cameraStream = null;
  }
  document.getElementById('cameraSection').style.display = 'none';
  document.getElementById('btnStartCamera').style.display = 'inline-block';
  setStatus('Kamera ditutup. Siap untuk foto baru.');
}

async function switchCamera() {
  currentCameraFacing = currentCameraFacing === 'environment' ? 'user' : 'environment';
  if (cameraStream) {
    await startCamera(); // restart with new facing mode
  }
}

function capturePhoto() {
  const video = document.getElementById('cameraVideo');
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, 0, 0);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.9);

  currentImage = dataUrl;
  previewImg.src = currentImage;
  previewImg.style.display = 'block';
  document.getElementById('previewImg').style.display = 'block';

  stopCamera();
  document.getElementById('btnReOcr').disabled = false;

  // Auto-run OCR after capture
  setStatus('Foto diambil. Menjalankan OCR...', true);
  runOcr();
}

function handleFiles(files) {
  if (!files.length) return;
  const f = files[0];
  if (!f.type.startsWith('image/')) { alert('Harap pilih file gambar.'); return; }
  const reader = new FileReader();
  reader.onload = (ev)=>{
    currentImage = ev.target.result;
    previewImg.src = currentImage;
    previewImg.style.display = 'block';
    document.getElementById('previewImg').style.display = 'block';
    document.getElementById('btnReOcr').disabled = false;

    // Auto-run OCR after upload
    setStatus('Foto diunggah. Menjalankan OCR...', true);
    runOcr();
  };
  reader.readAsDataURL(f);
}

function showTable(rows) {
  tableBody.innerHTML = '';
  if (rows.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="9" class="empty">Belum ada data. Silakan unggah foto dan jalankan OCR.</td></tr>';
    downloadBox.style.display = 'none';
    return;
  }
  rows.forEach((row, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="col-num row-index">${i+1}</td>
      ${COLUMNS.slice(1).map((col, ci) => {
        const val = row[col] || '';
        return `<td><input data-row="${i}" data-col="${col}" value="${escapeHtml(val)}" onchange="updateCell(this)"></td>`;
      }).join('')}
      <td class="actions-col"><button class="danger" style="padding:4px 8px;font-size:0.8rem;" onclick="removeRow(${i})">x</button></td>
    `;
    tableBody.appendChild(tr);
  });
  downloadBox.style.display = 'flex';
}

function escapeHtml(t) {
  return String(t).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\'":"&#39;"}[c]));
}

function updateCell(el) {
  // in-place edit already updates value; we just read from DOM on download
}

async function initWorker() {
  if (tesseractWorker) return tesseractWorker;
  tesseractWorker = Tesseract.createWorker({
    logger: m => {
      if (m.status === 'recognizing text') setStatus('Sedang membaca teks... (' + Math.round(m.progress*100) + '%)', true);
    }
  });
  await tesseractWorker.load();
  await tesseractWorker.loadLanguage(langSelect.value);
  await tesseractWorker.initialize(langSelect.value);
  return tesseractWorker;
}

langSelect.addEventListener('change', async ()=>{
  if (tesseractWorker) {
    await tesseractWorker.terminate();
    tesseractWorker = null;
  }
  if (currentImage) setStatus('Bahasa diubah. Siap untuk OCR ulang.');
});

async function runOcr() {
  if (!currentImage) { setStatus('Silakan unggah foto terlebih dahulu.'); return; }
  setStatus('Memulai OCR...', true);
  btnReOcr.disabled = true;
  try {
    const worker = await initWorker();
    const res = await worker.recognize(currentImage);
    originalOcrWords = res.data.words || [];
    const table = parseTableFromWords(originalOcrWords);
    showTable(table);
    setStatus(`OCR selesai. ${table.length} baris terdeteksi. Silakan periksa dan edit sebelum unduh.`);
  } catch (err) {
    console.error(err);
    setStatus('Gagal menjalankan OCR: ' + err.message);
  } finally {
    btnReOcr.disabled = false;
  }
}

// ---------- Table Parsing from OCR words ----------
function parseTableFromWords(words) {
  if (!words.length) return [];

  // Tampilkan teks mentah hasil OCR untuk debugging
  const rawDiv = document.getElementById('rawOcrText');
  if (rawDiv) {
    const lines = [];
    const sorted = [...words].sort((a,b) => {
      const dy = ((a.bbox[1]+a.bbox[3])/2) - ((b.bbox[1]+b.bbox[3])/2);
      if (Math.abs(dy) < 10) return ((a.bbox[0]+a.bbox[2])/2) - ((b.bbox[0]+b.bbox[2])/2);
      return dy;
    });
    let cur = [];
    let lastCy = null;
    for (const w of sorted) {
      const cy = (w.bbox[1]+w.bbox[3])/2;
      if (lastCy === null || Math.abs(cy - lastCy) < 12) {
        cur.push(w.text);
        lastCy = cy;
      } else {
        lines.push(cur.join(' '));
        cur = [w.text];
        lastCy = cy;
      }
    }
    if (cur.length) lines.push(cur.join(' '));
    rawDiv.textContent = lines.join('\n');
  }

  const sorted = words.map(w => {
    const [x0,y0,x1,y1] = w.bbox;
    return { text: w.text, x0, y0, x1, y1, cx: (x0+x1)/2, cy: (y0+y1)/2 };
  }).sort((a,b) => {
    const dy = a.cy - b.cy;
    if (Math.abs(dy) < 10) return a.cx - b.cx;
    return dy;
  });

  const lines = [];
  let cur = [];
  let lastCy = null;
  for (const w of sorted) {
    const cy = (w.bbox[1]+w.bbox[3])/2;
    if (lastCy === null || Math.abs(cy - lastCy) < 12) {
      cur.push(w);
      lastCy = cy;
    } else {
      lines.push(cur);
      cur = [w];
      lastCy = cy;
    }
  }
  if (cur.length) lines.push(cur);

  // Cluster X positions for column detection
  const allX = sorted.map(w => w.cx);
  if (allX.length === 0) return [];

  const xs = [...allX].sort((a,b)=>a-b);
  const colClusters = [];
  let curCluster = [xs[0]];
  for (let i=1;i<xs.length;i++) {
    if (xs[i] - curCluster[curCluster.length-1] < 40) {
      curCluster.push(xs[i]);
    } else {
      colClusters.push(curCluster);
      curCluster = [xs[i]];
    }
  }
  if (curCluster.length) colClusters.push(curCluster);

  // Ensure we have a reasonable number of columns (8 is typical)
  let colCenters = colClusters.map(g => g.reduce((s,v)=>s+v,0)/g.length);
  if (colCenters.length < 3 || colCenters.length > 12) {
    const minX = Math.min(...sorted.map(w=>w.x0));
    const maxX = Math.max(...sorted.map(w=>w.x1));
    const step = (maxX - minX) / 8;
    colCenters = [];
    for (let i=0;i<8;i++) colCenters.push(minX + step*(i+0.5));
  }

  // Detect header row (optional)
  let headerLineIdx = -1;
  for (let i=0;i<lines.length;i++) {
    const joined = lines[i].map(w=>w.text).join(' ').toLowerCase();
    if (joined.includes('nama') || joined.includes('barang') || joined.includes('stock')) {
      headerLineIdx = i; break;
    }
  }

  const dataLines = headerLineIdx >= 0 ? lines.slice(headerLineIdx+1) : lines;
  const rows = [];

  for (const line of dataLines) {
    const joined = line.map(w=>w.text).join(' ').trim();
    if (!joined) continue;
    if (/^(date|tanggal|opening|closing)/i.test(joined)) continue;

    const row = {};
    COLUMNS.forEach(col => row[col] = '');
    const lineSorted = [...line].sort((a,b)=>a.cx-b.cx);
    lineSorted.forEach(w=>{
      let bestIdx = 0, bestDist = Infinity;
      colCenters.forEach((c, idx)=>{
        const d = Math.abs(w.cx - c);
        if (d < bestDist) { bestDist = d; bestIdx = idx; }
      });
      const col = COLUMNS[bestIdx] || COLUMNS[COLUMNS.length-1];
      row[col] = (row[col] ? row[col] + ' ' : '') + w.text;
    });
    if (Object.values(row).some(v=>v.trim())) rows.push(row);
  }

  // Fallback: one row per line if no data rows found
  if (rows.length === 0) {
    return lines.filter(l=>l.map(w=>w.text).join(' ').trim()).map((line,i)=>({
      NO: i+1, Nama Barang: line.map(w=>w.text).join(' '), Qty:'', Satuan:'', Stock Awal:'', Masuk:'', Stock Akhir:'', Keterangan:''
    }));
  }
  return rows;
}

// ---------- Table actions ----------
function addRow() {
  const rows = getRowsFromDom();
  rows.push({ NO:'', Nama Barang:'', Qty:'', Satuan:'', Stock Awal:'', Masuk:'', Stock Akhir:'', Keterangan:'' });
  showTable(rows);
}

function removeRow(idx) {
  const rows = getRowsFromDom();
  rows.splice(idx, 1);
  showTable(rows);
}

function clearTable() {
  if (!confirm('Hapus semua data tabel?')) return;
  tableBody.innerHTML = '<tr><td colspan="9" class="empty">Tabel dikosongkan.</td></tr>';
  downloadBox.style.display = 'none';
}

function getRowsFromDom() {
  const rows = [];
  tableBody.querySelectorAll('tr').forEach(tr=>{
    const inputs = tr.querySelectorAll('input');
    if (!inputs.length) return;
    const row = {};
    COLUMNS.forEach((col, ci)=>{
      if (col === 'NO') return;
      row[col] = inputs[ci-1] ? inputs[ci-1].value : '';
    });
    rows.push(row);
  });
  return rows;
}

// ---------- Download ----------
function downloadExcel() {
  const rows = getRowsFromDom();
  if (!rows.length) { alert('Tidak ada data untuk diunduh.'); return; }
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Stok Kedai');
  XLSX.writeFile(wb, 'stok_kedai_hasil.xlsx');
}

function downloadCsv() {
  const rows = getRowsFromDom();
  if (!rows.length) { alert('Tidak ada data untuk diunduh.'); return; }
  const lines = [COLUMNS.join(',')];
  rows.forEach(r=>{
    lines.push(COLUMNS.map(c=>'"'+String(r[c]||'').replace(/"/g,'""')+'"').join(','));
  });
  const blob = new Blob([lines.join('\n')], {type:'text/csv;charset=utf-8;'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href=url; a.download='stok_kedai_hasil.csv'; a.click();
  URL.revokeObjectURL(url);
}

function copyCsv() {
  const rows = getRowsFromDom();
  if (!rows.length) { alert('Tidak ada data.'); return; }
  const lines = [COLUMNS.join('\t')];
  rows.forEach(r=> lines.push(COLUMNS.map(c=>r[c]||'').join('\t')));
  navigator.clipboard.writeText(lines.join('\n')).then(()=> alert('Disalin ke clipboard. Tempel ke Excel.'));
}

window.runOcr = runOcr;
window.addRow = addRow;
window.removeRow = removeRow;
window.clearTable = clearTable;
window.downloadExcel = downloadExcel;
window.downloadCsv = downloadCsv;
window.copyCsv = copyCsv;
window.updateCell = updateCell;
window.startCamera = startCamera;
window.stopCamera = stopCamera;
window.switchCamera = switchCamera;
window.capturePhoto = capturePhoto;
