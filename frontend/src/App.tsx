import React, { useState, useRef, useEffect, useMemo, SyntheticEvent } from 'react';
import { 
  FileSpreadsheet, Image as ImageIcon, Folder, Settings, 
  Download, Play, CheckCircle2, AlertCircle, Plus, Minus, X, Trash2,
  ChevronLeft, ChevronRight, Layout, Type, Image as ImgIcon, MousePointer2,
  Bold, Hash, Scissors, WrapText, Maximize2, Check, Images
} from 'lucide-react';
import { Rnd } from 'react-rnd';
import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';
import { generateCertificates, ProgressState, formatTextValue } from './utils/generate';
import { PhotoExtractor } from './components/PhotoExtractor';
import { detectHeaderRow, extractGridFromWorksheet } from './utils/excelPhotoExtractor';
import './index.css';

// Initialize Supabase client
const SUPABASE_URL = 'https://yolgqavimghcmpkqmhdy.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlvbGdxYXZpbWdoY21wa3FtaGR5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzMwMjA2MjIsImV4cCI6MjA4ODU5NjYyMn0.NK6_eoUFYB6Zic5IqevDrdWnbLkmTxY_OwASDBRK60Q';
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

interface TextElement {
  id: string;
  column: string;
  x: number;
  y: number;
  w: number;
  h: number;
  font_size: number;
  font_family: string;
  extract_numbers?: boolean;
  word_split_enabled?: boolean;
  word_start?: number;
  word_end?: number;
  multiline?: boolean;
}

interface Config {
  template_width?: number;
  template_height?: number;
  photo_enabled: boolean;
  photo_column: string;
  photo_x: number;
  photo_y: number;
  photo_w: number;
  photo_h: number;
  text_elements: TextElement[];
}

const FONTS = [
  { label: 'Arial', value: 'arial.ttf' },
  { label: 'Arial (Bold)', value: 'arialbd.ttf' },
  { label: 'Times New Roman', value: 'times.ttf' },
  { label: 'Times New Roman (Bold)', value: 'timesbd.ttf' },
  { label: 'Calibri', value: 'calibri.ttf' },
  { label: 'Georgia', value: 'georgia.ttf' },
];

const getCssForFont = (fontFile: string): React.CSSProperties => {
  let family = 'Arial';
  let weight: React.CSSProperties['fontWeight'] = 'normal';

  const f = fontFile.toLowerCase();
  if (f.includes('times')) family = '"Times New Roman", Times, serif';
  else if (f.includes('calibri')) family = 'Calibri, sans-serif';
  else if (f.includes('georgia')) family = 'Georgia, serif';

  if (f.includes('bd') || f.includes('bold')) weight = 'bold';

  return { fontFamily: family, fontWeight: weight };
};

function App() {
  const [activeTab, setActiveTab] = useState<'studio' | 'extractor'>('studio');
  const [downloadMode, setDownloadMode] = useState<'zip' | 'merged'>('zip');
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [allRows, setAllRows] = useState<Record<string, string>[]>([]);
  const [previewIndex, setPreviewIndex] = useState(0);

  const [templateFile, setTemplateFile] = useState<File | null>(null);
  const [templateUrl, setTemplateUrl] = useState<string | null>(null);

  const [photos, setPhotos] = useState<FileList | File[] | null>(null);

  const [naturalSize, setNaturalSize] = useState({ width: 2000, height: 1414 });
  const [bgSize, setBgSize] = useState({ width: 2000, height: 1414 });
  const [isResizeModalOpen, setIsResizeModalOpen] = useState(false);
  const [resizeCustomW, setResizeCustomW] = useState(2000);
  const [resizeCustomH, setResizeCustomH] = useState(1414);
  const [lockAspect, setLockAspect] = useState(true);
  const [scaleElementsOnResize, setScaleElementsOnResize] = useState(true);
  const [showWordSplitMenu, setShowWordSplitMenu] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [activeElement, setActiveElement] = useState<string | null>(null);

  const [config, setConfig] = useState<Config>({
    template_width: 2000,
    template_height: 1414,
    photo_enabled: false,
    photo_column: '',
    photo_x: 100,
    photo_y: 100,
    photo_w: 300,
    photo_h: 380,
    text_elements: []
  });

  const [status, setStatus] = useState<'idle' | 'generating' | 'completed' | 'error'>('idle');
  const [progress, setProgress] = useState({ total: 0, current: 0, skipped: 0, error_msg: '' });
  const [isUploading, setIsUploading] = useState(false);

  const [currentPhotoUrl, setCurrentPhotoUrl] = useState<string | null>(null);

  useEffect(() => {
    if (config.photo_enabled && config.photo_column && photos && allRows.length > 0) {
      const currentRow = allRows[previewIndex] || {};
      const identifierForPhoto = String(currentRow[config.photo_column] || '').toUpperCase().trim();
      
      let matchedFile: File | undefined;
      for (let i = 0; i < photos.length; i++) {
        const file = photos[i];
        const nameWithoutExt = file.name.substring(0, file.name.lastIndexOf('.')).toUpperCase().trim() || file.name.toUpperCase().trim();
        if (nameWithoutExt === identifierForPhoto) {
          matchedFile = file;
          break;
        }
      }

      if (matchedFile) {
        const url = URL.createObjectURL(matchedFile);
        setCurrentPhotoUrl(url);
        return () => URL.revokeObjectURL(url);
      } else {
        setCurrentPhotoUrl(null);
      }
    } else {
      setCurrentPhotoUrl(null);
    }
  }, [config.photo_enabled, config.photo_column, photos, allRows, previewIndex]);

  const validationIssues = useMemo(() => {
    if (allRows.length === 0) return [];
    
    const issues: React.ReactNode[] = [];
    const missingTextRows: any[] = [];
    const missingPhotoRows: any[] = [];

    const availablePhotos = new Set<string>();
    if (config.photo_enabled && photos) {
      for (let i = 0; i < photos.length; i++) {
         const file = photos[i];
         const nameWithoutExt = file.name.substring(0, file.name.lastIndexOf('.')).toUpperCase().trim() || file.name.toUpperCase().trim();
         availablePhotos.add(nameWithoutExt);
      }
    }

    allRows.forEach(row => {
      let isMissingText = false;
      if (config.text_elements.length > 0) {
        isMissingText = config.text_elements.some(el => {
           const val = String(row[el.column] || '');
           return !val || val === 'undefined';
        });
        if (isMissingText) missingTextRows.push(row);
      }

      if (config.photo_enabled && config.photo_column && !isMissingText) {
         const id = String(row[config.photo_column] || '').toUpperCase().trim();
         if (id && !availablePhotos.has(id)) {
             missingPhotoRows.push(row);
         }
      }
    });

    const getRowIdentifier = (row: any) => {
        const idCol = config.photo_column || (config.text_elements[0]?.column) || '';
        let idVal = idCol ? String(row[idCol] || '') : '';
        let nameVal = '';
        const possibleNameCols = Object.keys(row).filter(k => k.toUpperCase().includes('NAME'));
        if (possibleNameCols.length > 0) {
            nameVal = String(row[possibleNameCols[0]] || '');
        }
        if (nameVal && idVal && nameVal !== idVal) {
            return `${nameVal} [${idVal}]`;
        }
        return nameVal || idVal || 'Unknown';
    };

    if (missingTextRows.length > 0) {
      const examples = missingTextRows.slice(0, 5).map(getRowIdentifier).join(', ');
      const extra = missingTextRows.length > 5 ? ` and ${missingTextRows.length - 5} more` : '';
      issues.push(<span key="text">⚠️ <strong>{missingTextRows.length} record(s) missing text fields</strong>: {examples}{extra}</span>);
    }
    if (config.photo_enabled && missingPhotoRows.length > 0) {
      const examples = missingPhotoRows.slice(0, 5).map(getRowIdentifier).join(', ');
      const extra = missingPhotoRows.length > 5 ? ` and ${missingPhotoRows.length - 5} more` : '';
      issues.push(<span key="photo">⚠️ <strong>{missingPhotoRows.length} record(s) missing matching photos</strong>: {examples}{extra}</span>);
    }

    return issues;
  }, [config, allRows, photos]);

  // History State
  const [past, setPast] = useState<Config[]>([]);
  const [future, setFuture] = useState<Config[]>([]);

  const updateConfigWithHistory = (newConfigOrUpdater: React.SetStateAction<Config>) => {
    setConfig(prev => {
      const nextConfig = typeof newConfigOrUpdater === 'function' ? (newConfigOrUpdater as any)(prev) : newConfigOrUpdater;
      setPast(p => [...p, prev]);
      setFuture([]);
      return nextConfig;
    });
  };

  const undo = () => {
    setPast(p => {
      if (p.length === 0) return p;
      const previous = p[p.length - 1];
      setConfig(current => {
        setFuture(f => [current, ...f]);
        return previous;
      });
      return p.slice(0, p.length - 1);
    });
  };

  const redo = () => {
    setFuture(f => {
      if (f.length === 0) return f;
      const next = f[0];
      setConfig(current => {
        setPast(p => [...p, current]);
        return next;
      });
      return f.slice(1);
    });
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'SELECT') return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        redo();
        return;
      }

      if (!activeElement) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (activeElement === 'PHOTO') {
          updateConfigWithHistory(c => ({ ...c, photo_enabled: false }));
          setActiveElement(null);
        } else {
          updateConfigWithHistory(c => ({ ...c, text_elements: c.text_elements.filter(el => el.id !== activeElement) }));
          setActiveElement(null);
        }
        return;
      }

      const step = e.shiftKey ? 10 : 1;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        if (activeElement === 'PHOTO') {
          updateConfigWithHistory(c => {
            let { photo_x, photo_y } = c;
            if (e.key === 'ArrowUp') photo_y -= step;
            if (e.key === 'ArrowDown') photo_y += step;
            if (e.key === 'ArrowLeft') photo_x -= step;
            if (e.key === 'ArrowRight') photo_x += step;
            return { ...c, photo_x, photo_y };
          });
        } else {
          updateConfigWithHistory(c => ({
            ...c,
            text_elements: c.text_elements.map(el => {
              if (el.id === activeElement) {
                let { x, y } = el;
                if (e.key === 'ArrowUp') y -= step;
                if (e.key === 'ArrowDown') y += step;
                if (e.key === 'ArrowLeft') x -= step;
                if (e.key === 'ArrowRight') x += step;
                return { ...el, x, y };
              }
              return el;
            })
          }));
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeElement]);

  useEffect(() => {
    const updateScale = () => {
      if (containerRef.current && templateUrl) {
        const cw = containerRef.current.clientWidth;
        const ch = containerRef.current.clientHeight;
        const scaleX = (cw - 40) / bgSize.width;
        const scaleY = (ch - 40) / bgSize.height;
        setScale(Math.min(scaleX, scaleY, 1));
      }
    };
    window.addEventListener('resize', updateScale);
    // Initial scale check with slight delay to ensure DOM is ready
    setTimeout(updateScale, 50);
    return () => window.removeEventListener('resize', updateScale);
  }, [bgSize, templateUrl, status]);

  const onImageLoad = (e: SyntheticEvent<HTMLImageElement, Event>) => {
    const img = e.currentTarget;
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    setNaturalSize({ width: w, height: h });
    setBgSize({ width: w, height: h });
    setResizeCustomW(w);
    setResizeCustomH(h);
    setConfig(prev => ({ ...prev, template_width: w, template_height: h }));
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setIsUploading(true);
      try {
        const data = await file.arrayBuffer();
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheet = workbook.SheetNames[0];
        const ws = workbook.Sheets[firstSheet];
        const grid = extractGridFromWorksheet(ws);
        const headerRowNum = detectHeaderRow(grid);

        if (headerRowNum > 1 && grid.length >= headerRowNum) {
          const headerCells = grid[headerRowNum - 1];
          const validCols: { colIndex: number; label: string }[] = [];
          headerCells.forEach((label, colIndex) => {
            if (label.trim().length > 0) validCols.push({ colIndex, label: label.trim() });
          });

          const headersList = validCols.map(c => c.label);
          const stringRows: Record<string, string>[] = [];
          for (let r = headerRowNum; r < grid.length; r++) {
            const cells = grid[r];
            if (cells.some(c => c.trim().length > 0)) {
              const strRow: Record<string, string> = {};
              validCols.forEach(vc => { strRow[vc.label] = cells[vc.colIndex] || ''; });
              stringRows.push(strRow);
            }
          }

          if (stringRows.length === 0) throw new Error("Excel file has no data rows");

          // Normalize workbook so generateCertificates reads clean headers from row 1
          const cleanWs = XLSX.utils.json_to_sheet(stringRows, { header: headersList });
          const cleanWb = XLSX.utils.book_new();
          XLSX.utils.book_append_sheet(cleanWb, cleanWs, 'Data');
          const outArray = XLSX.write(cleanWb, { bookType: 'xlsx', type: 'array' });
          const cleanFile = new File([outArray], file.name, { type: file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

          setExcelFile(cleanFile);
          setHeaders(headersList);
          setAllRows(stringRows);
          setPreviewIndex(0);

          let pCol = config.photo_column;
          if (!pCol && headersList.length > 0) {
            pCol = headersList.find(h => h.toUpperCase().includes('CERTIFICATE') || h.toUpperCase().includes('ID')) || headersList[0];
            setConfig(prev => ({ ...prev, photo_column: pCol }));
          }
        } else {
          const rows = XLSX.utils.sheet_to_json<Record<string, any>>(ws);
          if (rows.length > 0) {
            const headersList = Object.keys(rows[0]);
            setExcelFile(file);
            setHeaders(headersList);

            const stringRows = rows.map(row => {
              const strRow: Record<string, string> = {};
              headersList.forEach(h => { strRow[h] = String(row[h] || ''); });
              return strRow;
            });

            setAllRows(stringRows);
            setPreviewIndex(0);

            let pCol = config.photo_column;
            if (!pCol && headersList.length > 0) {
              pCol = headersList.find(h => h.toUpperCase().includes('CERTIFICATE') || h.toUpperCase().includes('ID')) || headersList[0];
              setConfig(prev => ({ ...prev, photo_column: pCol }));
            }
          } else {
            throw new Error("Excel file is empty");
          }
        }
      } catch (err: any) {
        alert("Error: " + (err.message));
        setExcelFile(null);
      } finally {
        setIsUploading(false);
      }
    }
  };

  const handleSendToStudio = (payload: {
    cleanExcelFile: File;
    headers: string[];
    rows: Record<string, string>[];
    photoFiles: File[];
    certColumn: string;
  }) => {
    setExcelFile(payload.cleanExcelFile);
    setHeaders(payload.headers);
    setAllRows(payload.rows);
    setPreviewIndex(0);
    setPhotos(payload.photoFiles);
    setConfig(prev => ({
      ...prev,
      photo_enabled: true,
      photo_column: payload.certColumn || prev.photo_column,
    }));
    setActiveTab('studio');
  };

  const handleTemplateUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setTemplateFile(file);
      // Removed heavy browser-image-compression for instant canvas preview.
      setTemplateUrl(URL.createObjectURL(file));
    }
  };

  const handlePhotosUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setPhotos(e.target.files);
      setConfig(prev => ({ ...prev, photo_enabled: true }));
    }
  };

  const addTextElement = (columnName: string) => {
    const newEl: TextElement = {
      id: Math.random().toString(36).substr(2, 9),
      column: columnName,
      x: bgSize.width / 2 - 250,
      y: bgSize.height / 2,
      w: 500,
      h: 80,
      font_size: 40,
      font_family: 'arialbd.ttf'
    };
    updateConfigWithHistory(c => ({ ...c, text_elements: [...c.text_elements, newEl] }));
    setActiveElement(newEl.id);
  };

  const removeTextElement = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    updateConfigWithHistory(c => ({
      ...c,
      text_elements: c.text_elements.filter(el => el.id !== id)
    }));
    if (activeElement === id) setActiveElement(null);
  };

  const updateTextElement = (id: string, updates: Partial<TextElement>) => {
    updateConfigWithHistory(c => ({
      ...c,
      text_elements: c.text_elements.map(el => el.id === id ? { ...el, ...updates } : el)
    }));
  };

  const activeTextElement = useMemo(() => {
    return config.text_elements.find(el => el.id === activeElement) || null;
  }, [config.text_elements, activeElement]);

  const isBold = useMemo(() => {
    if (!activeTextElement) return false;
    const f = activeTextElement.font_family.toLowerCase();
    return f.includes('bd') || f.includes('bold');
  }, [activeTextElement]);

  const toggleBold = (el: TextElement) => {
    if (el.font_family === 'arial.ttf') updateTextElement(el.id, { font_family: 'arialbd.ttf' });
    else if (el.font_family === 'arialbd.ttf') updateTextElement(el.id, { font_family: 'arial.ttf' });
    else if (el.font_family === 'times.ttf') updateTextElement(el.id, { font_family: 'timesbd.ttf' });
    else if (el.font_family === 'timesbd.ttf') updateTextElement(el.id, { font_family: 'times.ttf' });
    else {
      if (el.font_family.includes('bd') || el.font_family.includes('bold')) {
        updateTextElement(el.id, { font_family: 'arial.ttf' });
      } else {
        updateTextElement(el.id, { font_family: 'arialbd.ttf' });
      }
    }
  };

  const applyResize = (newW: number, newH: number) => {
    const validW = Math.max(100, Math.min(10000, Math.round(newW)));
    const validH = Math.max(100, Math.min(10000, Math.round(newH)));
    
    if (scaleElementsOnResize && bgSize.width > 0 && bgSize.height > 0) {
      const scaleX = validW / bgSize.width;
      const scaleY = validH / bgSize.height;
      const fontScale = Math.min(scaleX, scaleY);

      
      updateConfigWithHistory(prev => ({
        ...prev,
        template_width: validW,
        template_height: validH,
        photo_x: Math.round(prev.photo_x * scaleX),
        photo_y: Math.round(prev.photo_y * scaleY),
        photo_w: Math.round(prev.photo_w * scaleX),
        photo_h: Math.round(prev.photo_h * scaleY),
        text_elements: prev.text_elements.map(el => ({
          ...el,
          x: Math.round(el.x * scaleX),
          y: Math.round(el.y * scaleY),
          w: Math.round(el.w * scaleX),
          h: Math.round(el.h * scaleY),
          font_size: Math.max(8, Math.round(el.font_size * fontScale))
        }))
      }));
    } else {
      updateConfigWithHistory(prev => ({
        ...prev,
        template_width: validW,
        template_height: validH
      }));
    }

    setBgSize({ width: validW, height: validH });
    setResizeCustomW(validW);
    setResizeCustomH(validH);
    setIsResizeModalOpen(false);
  };

  const startGeneration = async () => {
    if (!excelFile || !templateFile) return;
    setStatus('generating');
    
    const genConfig: Config = {
      ...config,
      template_width: bgSize.width,
      template_height: bgSize.height
    };

    await generateCertificates(excelFile, templateFile, photos, genConfig, downloadMode, (prog: ProgressState) => {
        setProgress(prog);
        setStatus(prog.status);
    });
  };

  const handleDownload = () => {
    alert(downloadMode === 'zip' 
      ? "ZIP file was already downloaded to your computer automatically!" 
      : "Merged PDF was already downloaded to your computer automatically!");
  };

  const allReady = excelFile && templateFile;
  const currentPreviewData = allRows.length > 0 ? allRows[previewIndex] : {};

  return (
    <div className="app-container">
      {/* Top Navbar */}
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem' }}>
          <div className="brand" onClick={() => setActiveTab('studio')} style={{ cursor: 'pointer' }}>
            <div className="brand-badge">CS</div>
            <span className="brand-title">Certificate Studio</span>
          </div>

          <nav className="topbar-nav" aria-label="Main navigation">
            <button
              type="button"
              className={`nav-tab-btn ${activeTab === 'studio' ? 'active' : ''}`}
              onClick={() => setActiveTab('studio')}
            >
              <Layout size={15} />
              <span>Studio Editor</span>
            </button>
            <button
              type="button"
              className={`nav-tab-btn ${activeTab === 'extractor' ? 'active' : ''}`}
              onClick={() => setActiveTab('extractor')}
            >
              <Images size={15} />
              <span>Photo Extractor</span>
            </button>
          </nav>
        </div>

        {/* Center: Template Dimensions Display & Resize Tool */}
        {activeTab === 'studio' && templateUrl && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <button 
              type="button" 
              className="canva-resize-badge-btn"
              onClick={() => {
                setResizeCustomW(bgSize.width);
                setResizeCustomH(bgSize.height);
                setIsResizeModalOpen(true);
              }}
              title="Click to view and resize template dimensions"
            >
              <Maximize2 size={15} />
              <span>{bgSize.width} × {bgSize.height} px</span>
              <span className="resize-tag">Resize</span>
            </button>
          </div>
        )}

        <div className="topbar-actions">
          {activeTab === 'studio' ? (
            <>
              {isUploading && <span style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>Processing files...</span>}
              <div style={{ position: 'relative', display: 'flex', width: '280px', background: 'var(--bg-app)', padding: '0.35rem', borderRadius: '10px', boxShadow: 'var(--shadow-inset)' }}>
                <div style={{
                  position: 'absolute',
                  top: '0.35rem',
                  bottom: '0.35rem',
                  left: downloadMode === 'zip' ? '0.35rem' : '50%',
                  right: downloadMode === 'zip' ? '50%' : '0.35rem',
                  background: 'var(--accent-primary)',
                  borderRadius: '6px',
                  boxShadow: 'var(--shadow-md)',
                  transition: downloadMode === 'merged' 
                    ? 'left 0.5s cubic-bezier(0.4, 0, 0.2, 1), right 0.3s cubic-bezier(0.4, 0, 0.2, 1)' 
                    : 'left 0.3s cubic-bezier(0.4, 0, 0.2, 1), right 0.5s cubic-bezier(0.4, 0, 0.2, 1)'
                }}></div>
                <button onClick={() => setDownloadMode('zip')} style={{ flex: 1, position: 'relative', background: 'transparent', color: downloadMode === 'zip' ? 'white' : 'var(--text-primary)', border: 'none', cursor: 'pointer', padding: '0.4rem 0.5rem', fontSize: '0.85rem', fontWeight: 600, zIndex: 1, transition: 'color 0.4s ease' }}>ZIP (Individual)</button>
                <button onClick={() => setDownloadMode('merged')} style={{ flex: 1, position: 'relative', background: 'transparent', color: downloadMode === 'merged' ? 'white' : 'var(--text-primary)', border: 'none', cursor: 'pointer', padding: '0.4rem 0.5rem', fontSize: '0.85rem', fontWeight: 600, zIndex: 1, transition: 'color 0.4s ease' }}>Merged PDF</button>
              </div>
              <button className="btn btn-secondary" disabled={!allReady || status === 'generating' || isUploading} onClick={startGeneration}>
                {status === 'generating' || isUploading ? <div className="spin"><Settings size={18} /></div> : <Play size={18} />} 
                {status === 'generating' ? 'Generating...' : 'Generate'}
              </button>
            </>
          ) : (
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', fontWeight: 500 }}>
              Extract embedded photos from Excel &amp; download ZIP
            </span>
          )}
        </div>
      </header>

      <div style={{ display: activeTab === 'extractor' ? 'flex' : 'none', flex: 1, overflow: 'hidden' }}>
        <PhotoExtractor onSendToStudio={handleSendToStudio} />
      </div>

      <div className="main-workspace" style={{ display: activeTab === 'studio' ? 'flex' : 'none' }}>
        {/* Left Sidebar */}
        <aside className="sidebar">
          <div className="sidebar-header">
            <h2><Settings size={18} /> Assets & Configuration</h2>
          </div>
          <div className="sidebar-content">
            
            <label className={`upload-zone ${templateFile ? 'success' : ''}`}>
              <input type="file" accept="image/*" className="hidden-input" onChange={handleTemplateUpload} />
              <ImgIcon className="upload-icon" size={28} />
              <div>
                <div className="upload-label">{templateFile ? 'Template Loaded' : '1. Upload Template'}</div>
                <div className="upload-subtext">{templateFile ? templateFile.name : 'PNG or JPG background'}</div>
              </div>
            </label>

            <label className={`upload-zone ${excelFile ? 'success' : ''}`}>
              <input type="file" accept=".xlsx" className="hidden-input" onChange={handleExcelUpload} />
              <FileSpreadsheet className="upload-icon" size={28} />
              <div>
                <div className="upload-label">{excelFile ? 'Data Loaded' : '2. Upload Data'}</div>
                <div className="upload-subtext">{excelFile ? excelFile.name : '.xlsx spreadsheet'}</div>
              </div>
            </label>

            <label className={`upload-zone ${photos ? 'success' : ''}`}>
              <input type="file" accept="image/*" className="hidden-input" 
                // @ts-ignore
                webkitdirectory="true" directory="true" multiple onChange={handlePhotosUpload} 
              />
              <Folder className="upload-icon" size={28} />
              <div>
                <div className="upload-label">{photos ? `${photos.length} Photos Loaded` : '3. Photos Folder (Optional)'}</div>
                <div className="upload-subtext">{photos ? 'Photo matching enabled' : 'Names must match ID column'}</div>
              </div>
            </label>

            {headers.length > 0 && templateUrl && (
              <div style={{ marginTop: '0.5rem' }}>
                <h3 style={{ fontSize: '0.9rem', marginBottom: '0.75rem', color: 'var(--text-secondary)', fontWeight: 600 }}>Data Fields</h3>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                  {headers.map(h => (
                    <button key={h} className="add-element-btn" onClick={() => addTextElement(h)}>
                      <Plus size={14} /> {h}
                    </button>
                  ))}
                </div>

                {config.photo_enabled && (
                  <div className="settings-group" style={{ marginTop: '1.5rem' }}>
                    <label style={{ color: 'var(--accent-primary)', display: 'flex', alignItems: 'center', gap: '0.2rem' }}>
                       Match photos to column:
                    </label>
                    <select value={config.photo_column} onChange={e => setConfig({ ...config, photo_column: e.target.value })}>
                      {headers.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Main Canvas Area */}
        <main className="canvas-area" style={{ display: 'flex', flexDirection: 'column' }}>
          {validationIssues.length > 0 && allReady && (
             <div style={{ background: '#fef2f2', color: '#ef4444', padding: '0.75rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.25rem', borderBottom: '1px solid #fca5a5' }}>
               {validationIssues.map((msg, i) => <div key={i} style={{ fontSize: '0.9rem', fontWeight: 500 }}>{msg}</div>)}
             </div>
          )}
          {/* Canva-style Top Toolbar */}
          <div className="canva-toolbar-wrapper" style={{ top: validationIssues.length > 0 && allReady ? '60px' : '14px' }}>
            {activeTextElement && (
              <div className="canva-top-toolbar" onClick={e => e.stopPropagation()}>
                <div className="canva-field-badge" title={`Selected Field: ${activeTextElement.column}`}>
                  <Type size={14} />
                  <span>{activeTextElement.column}</span>
                </div>

                <div className="canva-toolbar-divider" />

                <select 
                  className="canva-font-select"
                  value={activeTextElement.font_family}
                  onChange={e => updateTextElement(activeTextElement.id, { font_family: e.target.value })}
                  title="Font Family"
                >
                  {FONTS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                </select>

                <div className="canva-size-controls">
                  <button 
                    type="button" 
                    className="canva-tool-btn" 
                    title="Decrease font size"
                    onClick={() => updateTextElement(activeTextElement.id, { font_size: Math.max(8, activeTextElement.font_size - 2) })}
                  >
                    <Minus size={14} />
                  </button>
                  <input 
                    type="number"
                    min="8"
                    max="300"
                    className="canva-size-input"
                    value={activeTextElement.font_size}
                    onChange={e => updateTextElement(activeTextElement.id, { font_size: Math.max(8, Math.min(300, +e.target.value || 8)) })}
                    title="Font Size (px)"
                  />
                  <button 
                    type="button" 
                    className="canva-tool-btn" 
                    title="Increase font size"
                    onClick={() => updateTextElement(activeTextElement.id, { font_size: Math.min(300, activeTextElement.font_size + 2) })}
                  >
                    <Plus size={14} />
                  </button>

                  <input 
                    type="range"
                    min="10"
                    max="250"
                    className="canva-size-slider"
                    value={activeTextElement.font_size}
                    onChange={e => updateTextElement(activeTextElement.id, { font_size: +e.target.value })}
                    title={`Slide to resize: ${activeTextElement.font_size}px`}
                  />
                </div>

                <button 
                  type="button" 
                  className={`canva-tool-btn ${isBold ? 'active' : ''}`}
                  title="Toggle Bold"
                  onClick={() => toggleBold(activeTextElement)}
                >
                  <Bold size={15} />
                </button>

                <button 
                  type="button"
                  className={`canva-pill-btn ${activeTextElement.extract_numbers ? 'active' : ''}`}
                  title="Extract numbers only from this field"
                  onClick={() => updateTextElement(activeTextElement.id, { extract_numbers: !activeTextElement.extract_numbers })}
                >
                  <Hash size={13} />
                  <span>Numbers Only</span>
                </button>

                <button 
                  type="button"
                  className={`canva-pill-btn ${activeTextElement.multiline ? 'active' : ''}`}
                  title="Wrap text into double / multiple lines within box"
                  onClick={() => updateTextElement(activeTextElement.id, { multiline: !activeTextElement.multiline })}
                >
                  <WrapText size={14} />
                  <span>Double Line</span>
                </button>

                <div style={{ position: 'relative' }}>
                  <button 
                    type="button"
                    className={`canva-pill-btn ${activeTextElement.word_split_enabled ? 'active' : ''}`}
                    title="Split words across separate lines or positions (e.g. BASIC on Line 1, SCIENCE on Line 2)"
                    onClick={() => setShowWordSplitMenu(!showWordSplitMenu)}
                  >
                    <Scissors size={14} />
                    <span>
                      {activeTextElement.word_split_enabled 
                        ? `Words ${activeTextElement.word_start || 1}${activeTextElement.word_end ? `-${activeTextElement.word_end}` : '+'}`
                        : 'Split Words'}
                    </span>
                  </button>

                  {showWordSplitMenu && (
                    <div className="canva-dropdown-popover" onClick={e => e.stopPropagation()}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                        <span style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--text-primary)' }}>Word Splitting</span>
                        <button type="button" onClick={() => setShowWordSplitMenu(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}>
                          <X size={14} />
                        </button>
                      </div>
                      <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.6rem', lineHeight: 1.3 }}>
                        Select words from <strong>{activeTextElement.column}</strong> to show in this position:
                      </p>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', marginBottom: '0.75rem' }}>
                        <button 
                          type="button"
                          className={`preset-chip ${!activeTextElement.word_split_enabled ? 'active' : ''}`}
                          onClick={() => {
                            updateTextElement(activeTextElement.id, { word_split_enabled: false });
                            setShowWordSplitMenu(false);
                          }}
                        >
                          Full Text (All Words)
                        </button>
                        <button 
                          type="button"
                          className={`preset-chip ${activeTextElement.word_split_enabled && activeTextElement.word_start === 1 && activeTextElement.word_end === 1 ? 'active' : ''}`}
                          onClick={() => {
                            updateTextElement(activeTextElement.id, { word_split_enabled: true, word_start: 1, word_end: 1 });
                            setShowWordSplitMenu(false);
                          }}
                        >
                          Line 1: Word 1 only (e.g. "BASIC")
                        </button>
                        <button 
                          type="button"
                          className={`preset-chip ${activeTextElement.word_split_enabled && activeTextElement.word_start === 2 && (!activeTextElement.word_end || activeTextElement.word_end === 0) ? 'active' : ''}`}
                          onClick={() => {
                            updateTextElement(activeTextElement.id, { word_split_enabled: true, word_start: 2, word_end: 0 });
                            setShowWordSplitMenu(false);
                          }}
                        >
                          Line 2: Word 2 to End (e.g. "SCIENCE")
                        </button>
                        <button 
                          type="button"
                          className={`preset-chip ${activeTextElement.word_split_enabled && activeTextElement.word_start === 1 && activeTextElement.word_end === 2 ? 'active' : ''}`}
                          onClick={() => {
                            updateTextElement(activeTextElement.id, { word_split_enabled: true, word_start: 1, word_end: 2 });
                            setShowWordSplitMenu(false);
                          }}
                        >
                          Words 1 to 2 (e.g. "COMPUTER SCIENCE")
                        </button>
                        <button 
                          type="button"
                          className={`preset-chip ${activeTextElement.word_split_enabled && activeTextElement.word_start === 3 && (!activeTextElement.word_end || activeTextElement.word_end === 0) ? 'active' : ''}`}
                          onClick={() => {
                            updateTextElement(activeTextElement.id, { word_split_enabled: true, word_start: 3, word_end: 0 });
                            setShowWordSplitMenu(false);
                          }}
                        >
                          Word 3 to End (e.g. "AND ENGINEERING")
                        </button>
                      </div>

                      <div style={{ borderTop: '1px solid #e5e7eb', paddingTop: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                        <span style={{ fontWeight: 600 }}>Custom:</span>
                        <span>Word</span>
                        <input 
                          type="number" 
                          min="1" 
                          max="20"
                          value={activeTextElement.word_start || 1}
                          onChange={e => updateTextElement(activeTextElement.id, { word_split_enabled: true, word_start: Math.max(1, +e.target.value || 1) })}
                          style={{ width: '38px', padding: '0.2rem', textAlign: 'center', borderRadius: '4px', border: '1px solid #d1d5db' }}
                        />
                        <span>to</span>
                        <input 
                          type="number" 
                          min="0" 
                          max="20"
                          placeholder="End"
                          value={activeTextElement.word_end || ''}
                          onChange={e => updateTextElement(activeTextElement.id, { word_split_enabled: true, word_end: Math.max(0, +e.target.value || 0) })}
                          style={{ width: '42px', padding: '0.2rem', textAlign: 'center', borderRadius: '4px', border: '1px solid #d1d5db' }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="canva-toolbar-divider" />

                <button 
                  type="button"
                  className="canva-tool-btn canva-delete-btn"
                  title="Delete element (Del)"
                  onClick={(e) => removeTextElement(activeTextElement.id, e)}
                >
                  <Trash2 size={16} />
                </button>

                <button 
                  type="button"
                  className="canva-tool-btn"
                  title="Deselect"
                  onClick={() => setActiveElement(null)}
                >
                  <X size={16} />
                </button>
              </div>
            )}

            {activeElement === 'PHOTO' && (
              <div className="canva-top-toolbar" onClick={e => e.stopPropagation()}>
                <div className="canva-field-badge">
                  <ImgIcon size={14} />
                  <span>Photo Frame</span>
                </div>

                <div className="canva-toolbar-divider" />

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                  <span>Match ID:</span>
                  <select 
                    className="canva-font-select"
                    value={config.photo_column}
                    onChange={e => setConfig({ ...config, photo_column: e.target.value })}
                  >
                    {headers.map(h => <option key={h} value={h}>{h}</option>)}
                  </select>
                </div>

                <div className="canva-toolbar-divider" />

                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 500, padding: '0 0.25rem' }}>
                  {config.photo_w} × {config.photo_h} px
                </span>

                <div className="canva-toolbar-divider" />

                <button 
                  type="button"
                  className="canva-tool-btn canva-delete-btn"
                  title="Remove Photo Frame"
                  onClick={() => {
                    updateConfigWithHistory(c => ({ ...c, photo_enabled: false }));
                    setActiveElement(null);
                  }}
                >
                  <Trash2 size={16} />
                </button>

                <button 
                  type="button"
                  className="canva-tool-btn"
                  title="Deselect"
                  onClick={() => setActiveElement(null)}
                >
                  <X size={16} />
                </button>
              </div>
            )}
          </div>

          <div className="canvas-container" ref={containerRef} onClick={() => setActiveElement(null)}>
            {!templateUrl ? (
              <div className="canvas-placeholder">
                <ImgIcon size={64} style={{ opacity: 0.3 }} />
                <p>Upload a template and data file to start designing.</p>
              </div>
            ) : (
              <div
                style={{
                  width: bgSize.width,
                  height: bgSize.height,
                  transform: `scale(${scale})`,
                  transformOrigin: 'top left',
                  background: `url(${templateUrl}) no-repeat top left`,
                  position: 'absolute',
                  top: '50%',
                  left: '50%',
                  marginTop: -(bgSize.height * scale) / 2,
                  marginLeft: -(bgSize.width * scale) / 2,
                  boxShadow: 'var(--shadow-lg)',
                  backgroundColor: 'white'
                }}
              >
                <img src={templateUrl} style={{ display: 'none' }} onLoad={onImageLoad} alt="preload" />

                {/* Photo Element */}
                {config.photo_enabled && (
                  <Rnd
                    scale={scale}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      border: activeElement === 'PHOTO' ? '3px solid var(--accent-primary)' : '2px dashed var(--accent-primary)',
                      background: 'rgba(255, 116, 23, 0.1)', cursor: 'move',
                      overflow: 'hidden'
                    }}
                    bounds="parent"
                    size={{ width: config.photo_w, height: config.photo_h }}
                    position={{ x: config.photo_x, y: config.photo_y }}
                    onMouseDown={(e: any) => { e.stopPropagation(); setActiveElement('PHOTO'); }}
                    onClick={(e: any) => { e.stopPropagation(); setActiveElement('PHOTO'); }}
                    onDragStart={() => setActiveElement('PHOTO')}
                    onDragStop={(e, d) => updateConfigWithHistory(c => ({ ...c, photo_x: d.x, photo_y: d.y }))}
                    onResizeStart={() => setActiveElement('PHOTO')}
                    onResizeStop={(e, dir, ref, delta, pos) => {
                      updateConfigWithHistory(c => ({ ...c, photo_w: parseInt(ref.style.width), photo_h: parseInt(ref.style.height), ...pos }));
                    }}
                  >
                    {currentPhotoUrl ? (
                      <img src={currentPhotoUrl} style={{ width: '100%', height: '100%', objectFit: 'cover' }} alt="Student Preview" draggable="false" />
                    ) : (
                      <span style={{ color: 'var(--accent-primary)', fontWeight: 'bold', fontSize: '24px' }}>PHOTO</span>
                    )}
                  </Rnd>
                )}

                {/* Text Elements */}
                {config.text_elements.map(el => {
                  const isActive = activeElement === el.id;
                  return (
                    <Rnd
                      scale={scale}
                      key={el.id}
                      style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        border: isActive ? '2px solid var(--accent-primary)' : '2px dashed rgba(255, 116, 23, 0.4)',
                        background: isActive ? 'rgba(255, 116, 23, 0.05)' : 'transparent',
                        cursor: 'move'
                      }}
                      bounds="parent"
                      enableResizing={{ left: true, right: true, top: false, bottom: false, topLeft: false, topRight: false, bottomLeft: false, bottomRight: false }}
                      size={{ width: el.w, height: el.h }}
                      position={{ x: el.x, y: el.y }}
                      onMouseDown={(e: any) => { e.stopPropagation(); setActiveElement(el.id); }}
                      onClick={(e: any) => { e.stopPropagation(); setActiveElement(el.id); }}
                      onDragStart={(e) => { e.stopPropagation(); setActiveElement(el.id); }}
                      onDragStop={(e, d) => updateTextElement(el.id, { x: d.x, y: d.y })}
                      onResizeStart={(e) => { e.stopPropagation(); setActiveElement(el.id); }}
                      onResizeStop={(e, dir, ref, delta, pos) => {
                        updateTextElement(el.id, { w: parseInt(ref.style.width), ...pos });
                      }}
                    >
                      {isActive && (
                        <div onClick={(e) => removeTextElement(el.id, e)} style={{ position: 'absolute', top: -30, right: 0, background: 'var(--error)', color: 'white', borderRadius: '50%', padding: '4px', cursor: 'pointer', zIndex: 10 }}>
                          <X size={16} />
                        </div>
                      )}

                      <div style={{
                        width: '100%',
                        height: '100%',
                        display: 'flex', justifyContent: 'center', alignItems: 'center',
                        fontSize: `${el.font_size}px`,
                        color: 'black',
                        whiteSpace: el.multiline ? 'pre-wrap' : 'nowrap',
                        wordBreak: el.multiline ? 'break-word' : 'normal',
                        textAlign: 'center',
                        lineHeight: 1.25,
                        ...getCssForFont(el.font_family)
                      }}>
                        {currentPreviewData[el.column]
                          ? formatTextValue(currentPreviewData[el.column], el)
                          : `<${el.column}>`}
                      </div>
                    </Rnd>
                  );
                })}
              </div>
            )}
          </div>

          {/* Bottom Pagination / Live Preview Bar */}
          {allRows.length > 0 && templateUrl && status !== 'generating' && status !== 'completed' && (
            <div className="live-preview-bar">
              <span style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', fontWeight: 500 }}>Live Preview</span>
              <div className="pagination-controls">
                <button className="btn btn-icon-only" onClick={() => setPreviewIndex(Math.max(0, previewIndex - 1))} disabled={previewIndex === 0}>
                  <ChevronLeft size={20} />
                </button>
                <span>Record {previewIndex + 1} of {allRows.length}</span>
                <button className="btn btn-icon-only" onClick={() => setPreviewIndex(Math.min(allRows.length - 1, previewIndex + 1))} disabled={previewIndex === allRows.length - 1}>
                  <ChevronRight size={20} />
                </button>
              </div>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Use arrow keys to align perfectly</span>
            </div>
          )}
        </main>
      </div>

      {/* Overlays for generating / completed */}
      {(status === 'generating' || status === 'completed') && (
        <div className="status-overlay">
          <div style={{ background: 'white', padding: '3rem', borderRadius: '16px', boxShadow: 'var(--shadow-lg)', maxWidth: '600px', width: '90%', textAlign: 'center' }}>
            {status === 'generating' ? (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem', fontWeight: 600 }}>
                  <span>Generating Certificates...</span>
                  <span style={{ color: 'var(--accent-primary)' }}>{progress.current} / {progress.total}</span>
                </div>
                <div className="progress-bar-container">
                  <div className="progress-bar-fill" style={{ width: `${progress.total ? (progress.current / progress.total) * 100 : 0}%` }}></div>
                </div>
                {progress.skipped > 0 && (
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                    Skipped: {progress.skipped} (Files missing properties)
                  </div>
                )}
              </>
            ) : (
              <>
                <CheckCircle2 size={64} style={{ color: 'var(--success)', margin: '0 auto 1.5rem' }} />
                <h2 style={{ fontSize: '1.5rem', fontWeight: 700, marginBottom: '0.5rem' }}>Batch Complete!</h2>
                <p style={{ color: 'var(--text-secondary)', marginBottom: '2rem' }}>Successfully generated {progress.current} certificates.</p>
                <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center' }}>
                  <button className="btn btn-secondary" onClick={() => setStatus('idle')}>Back to Editor</button>
                  <button className="btn btn-primary" onClick={handleDownload}><Download size={18} /> {downloadMode === 'zip' ? 'Download ZIP' : 'Download Merged PDF'}</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {status === 'error' && (
        <div className="status-overlay">
          <div style={{ background: 'white', padding: '3rem', borderRadius: '16px', boxShadow: 'var(--shadow-lg)', border: '1px solid var(--error)', maxWidth: '400px', textAlign: 'center' }}>
            <AlertCircle size={48} color="var(--error)" style={{ margin: '0 auto 1rem' }} />
            <h3 style={{ color: 'var(--error)', marginBottom: '0.5rem', fontSize: '1.25rem' }}>Generation Failed</h3>
            <p style={{ color: 'var(--text-secondary)', marginBottom: '2rem' }}>{progress.error_msg}</p>
            <button className="btn btn-primary" style={{ backgroundColor: 'var(--error)' }} onClick={() => setStatus('idle')}>
              Dismiss
            </button>
          </div>
        </div>
      )}
      {/* Template Resize Modal */}
      {isResizeModalOpen && (
        <div className="status-overlay" onClick={() => setIsResizeModalOpen(false)}>
          <div 
            className="resize-modal"
            onClick={e => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', borderBottom: '1px solid #f3f4f6', paddingBottom: '0.75rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Maximize2 size={20} color="var(--accent-primary)" />
                <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-primary)' }}>Resize Certificate Template</h3>
              </div>
              <button type="button" onClick={() => setIsResizeModalOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}>
                <X size={20} />
              </button>
            </div>

            <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '1.25rem' }}>
              Current Canvas: <strong>{bgSize.width} × {bgSize.height} px</strong> (Original: {naturalSize.width} × {naturalSize.height} px).
              This exact size is preserved when generating & printing PDFs.
            </p>

            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-primary)', display: 'block', marginBottom: '0.5rem' }}>
                Standard Print Presets:
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                <button 
                  type="button" 
                  className={`preset-btn ${resizeCustomW === 3508 && resizeCustomH === 2480 ? 'active' : ''}`}
                  onClick={() => { setResizeCustomW(3508); setResizeCustomH(2480); }}
                >
                  <strong>A4 Landscape (300 DPI)</strong>
                  <span>3508 × 2480 px (Standard Print)</span>
                </button>
                <button 
                  type="button" 
                  className={`preset-btn ${resizeCustomW === 2480 && resizeCustomH === 3508 ? 'active' : ''}`}
                  onClick={() => { setResizeCustomW(2480); setResizeCustomH(3508); }}
                >
                  <strong>A4 Portrait (300 DPI)</strong>
                  <span>2480 × 3508 px (Vertical)</span>
                </button>
                <button 
                  type="button" 
                  className={`preset-btn ${resizeCustomW === 1754 && resizeCustomH === 1240 ? 'active' : ''}`}
                  onClick={() => { setResizeCustomW(1754); setResizeCustomH(1240); }}
                >
                  <strong>A4 Landscape (150 DPI)</strong>
                  <span>1754 × 1240 px (Fast)</span>
                </button>
                <button 
                  type="button" 
                  className={`preset-btn ${resizeCustomW === naturalSize.width && resizeCustomH === naturalSize.height ? 'active' : ''}`}
                  onClick={() => { setResizeCustomW(naturalSize.width); setResizeCustomH(naturalSize.height); }}
                >
                  <strong>Original Template Size</strong>
                  <span>{naturalSize.width} × {naturalSize.height} px</span>
                </button>
              </div>
            </div>

            <div style={{ marginBottom: '1.25rem' }}>
              <label style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-primary)', display: 'block', marginBottom: '0.5rem' }}>
                Custom Dimensions:
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                <div style={{ flex: 1 }}>
                  <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Width (px)</span>
                  <input 
                    type="number"
                    min="100"
                    max="10000"
                    value={resizeCustomW}
                    onChange={e => {
                      const newW = +e.target.value;
                      setResizeCustomW(newW);
                      if (lockAspect && bgSize.width > 0) {
                        setResizeCustomH(Math.round(newW * (bgSize.height / bgSize.width)));
                      }
                    }}
                    style={{ width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '0.95rem', fontWeight: 600 }}
                  />
                </div>
                <span style={{ marginTop: '1rem', fontWeight: 700, color: 'var(--text-muted)' }}>×</span>
                <div style={{ flex: 1 }}>
                  <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Height (px)</span>
                  <input 
                    type="number"
                    min="100"
                    max="10000"
                    value={resizeCustomH}
                    onChange={e => {
                      const newH = +e.target.value;
                      setResizeCustomH(newH);
                      if (lockAspect && bgSize.height > 0) {
                        setResizeCustomW(Math.round(newH * (bgSize.width / bgSize.height)));
                      }
                    }}
                    style={{ width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '0.95rem', fontWeight: 600 }}
                  />
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '1.5rem', background: '#f9fafb', padding: '0.75rem', borderRadius: '8px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', cursor: 'pointer' }}>
                <input 
                  type="checkbox" 
                  checked={lockAspect} 
                  onChange={e => setLockAspect(e.target.checked)} 
                  style={{ accentColor: 'var(--accent-primary)' }}
                />
                Lock Aspect Ratio ({((bgSize.width / bgSize.height) || 1).toFixed(2)} : 1)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', cursor: 'pointer' }}>
                <input 
                  type="checkbox" 
                  checked={scaleElementsOnResize} 
                  onChange={e => setScaleElementsOnResize(e.target.checked)} 
                  style={{ accentColor: 'var(--accent-primary)' }}
                />
                Scale existing text & photo positions proportionally
              </label>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button 
                type="button" 
                className="btn btn-secondary" 
                onClick={() => setIsResizeModalOpen(false)}
              >
                Cancel
              </button>
              <button 
                type="button" 
                className="btn btn-primary" 
                onClick={() => applyResize(resizeCustomW, resizeCustomH)}
              >
                <Check size={16} /> Apply Resize
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
