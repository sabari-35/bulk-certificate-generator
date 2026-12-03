import React, { useState, useMemo, useEffect } from 'react';
import {
  FileSpreadsheet,
  Upload,
  Download,
  FolderDown,
  Search,
  Images,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import { saveAs } from 'file-saver';
import * as XLSX from 'xlsx';
import {
  ParsedExcelWorkbook,
  MatchedPhotoItem,
  inspectExcelForPhotos,
  matchPhotosWithCertNumbers,
  downloadPhotosFolderZip,
  detectCertColumnIndex,
  sanitizeFileName,
} from '../utils/excelPhotoExtractor';

interface PhotoExtractorProps {
  onSendToStudio?: (payload: {
    cleanExcelFile: File;
    headers: string[];
    rows: Record<string, string>[];
    photoFiles: File[];
    certColumn: string;
  }) => void;
}

export const PhotoExtractor: React.FC<PhotoExtractorProps> = ({ onSendToStudio }) => {
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ParsedExcelWorkbook | null>(null);
  const [certColIndex, setCertColIndex] = useState<number>(0);
  const [folderName, setFolderName] = useState<string>('extracted_photos');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [isZipping, setIsZipping] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  // Revoke object URLs when parsed changes or component unmounts
  useEffect(() => {
    return () => {
      if (parsed) {
        parsed.images.forEach(img => URL.revokeObjectURL(img.previewUrl));
      }
    };
  }, [parsed]);

  const loadWorkbook = async (file: File, sheetIdx = 0, overrideHeaderRow?: number) => {
    setIsProcessing(true);
    setErrorMsg(null);
    try {
      const result = await inspectExcelForPhotos(file, sheetIdx, overrideHeaderRow);
      setParsed(result);
      const bestCertCol = detectCertColumnIndex(result.headers);
      setCertColIndex(bestCertCol);

      if (!overrideHeaderRow && sheetIdx === 0) {
        const base = file.name.replace(/\.[^/.]+$/, '');
        setFolderName(`${sanitizeFileName(base)}_photos`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to parse Excel file.');
      setParsed(null);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setSourceFile(file);
      loadWorkbook(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && (file.name.toLowerCase().endsWith('.xlsx') || file.name.toLowerCase().endsWith('.xlsm'))) {
      setSourceFile(file);
      loadWorkbook(file);
    } else if (file) {
      setErrorMsg('Please upload an .xlsx Excel file containing embedded photos.');
    }
  };

  const nameColIndex = useMemo(() => {
    if (!parsed) return undefined;
    const found = parsed.headers.find(
      h => h.colIndex !== certColIndex && h.label.toUpperCase().includes('NAME') && !h.label.toUpperCase().includes('COURSE')
    );
    return found?.colIndex;
  }, [parsed, certColIndex]);

  const { matched, unmatchedImages } = useMemo(() => {
    if (!parsed) return { matched: [], unmatchedImages: [] };
    return matchPhotosWithCertNumbers(parsed, certColIndex, nameColIndex);
  }, [parsed, certColIndex, nameColIndex]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return matched;
    return matched.filter(
      item =>
        item.certNo.toLowerCase().includes(q) ||
        item.fileName.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q)
    );
  }, [matched, searchQuery]);

  const handleDownloadZip = async () => {
    if (matched.length === 0) return;
    setIsZipping(true);
    try {
      await downloadPhotosFolderZip(matched, folderName);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to create ZIP archive.');
    } finally {
      setIsZipping(false);
    }
  };

  const handleDownloadSingle = (item: MatchedPhotoItem) => {
    saveAs(item.blob, item.fileName);
  };

  const handleUseInStudio = () => {
    if (!parsed || !onSendToStudio || matched.length === 0) return;

    const cleanHeaders = parsed.headers.map(h => h.label);
    const cleanRows: Record<string, string>[] = parsed.dataRows.map(row => {
      const obj: Record<string, string> = {};
      parsed.headers.forEach(h => {
        obj[h.label] = row.rawCells[h.colIndex] || '';
      });
      return obj;
    });

    // Build a clean normalized .xlsx File (headers on row 1) so Certificate Studio generation works directly
    const ws = XLSX.utils.json_to_sheet(cleanRows, { header: cleanHeaders });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Data');
    const outArray = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const cleanExcelFile = new File([outArray], sourceFile?.name || 'extracted_data.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    const photoFiles = matched.map(
      item => new File([item.blob], item.fileName, { type: item.blob.type || 'image/jpeg' })
    );

    const certHeader = parsed.headers.find(h => h.colIndex === certColIndex)?.label || cleanHeaders[0] || '';

    onSendToStudio({
      cleanExcelFile,
      headers: cleanHeaders,
      rows: cleanRows,
      photoFiles,
      certColumn: certHeader,
    });
  };

  return (
    <div className="extractor-workspace">
      <div className="extractor-container">
        {/* Header Banner */}
        <div className="extractor-hero">
          <div className="extractor-hero-title">
            <div className="extractor-hero-icon">
              <Images size={26} />
            </div>
            <div>
              <h1>Excel Photo Extractor</h1>
              <p>
                Upload an <code>.xlsx</code> sheet with embedded student photos. Photos are matched row-by-row, named by
                their Certificate No., and packaged into a downloadable folder ZIP.
              </p>
            </div>
          </div>

          {parsed && (
            <label className="btn btn-secondary" style={{ cursor: 'pointer', flexShrink: 0 }}>
              <Upload size={16} />
              Upload Another Excel
              <input type="file" accept=".xlsx,.xlsm" className="hidden-input" onChange={handleFileChange} />
            </label>
          )}
        </div>

        {errorMsg && (
          <div className="extractor-alert error">
            <AlertCircle size={18} />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Upload Dropzone (Initial state) */}
        {!parsed && (
          <label
            className={`extractor-dropzone ${isDragging ? 'dragging' : ''}`}
            onDragOver={e => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
          >
            <input type="file" accept=".xlsx,.xlsm" className="hidden-input" onChange={handleFileChange} />
            <div className="extractor-dropzone-icon">
              {isProcessing ? <RefreshCw size={36} className="spin" /> : <FileSpreadsheet size={38} />}
            </div>
            <h2>{isProcessing ? 'Extracting embedded photos from Excel...' : 'Drop your Excel (.xlsx) file here'}</h2>
            <p>or click to browse from your computer — supports multi-row tables with embedded photos</p>
          </label>
        )}

        {/* Controls & Results */}
        {parsed && (
          <>
            {/* Configuration Panel */}
            <div className="extractor-config-card">
              <div className="extractor-config-grid">
                {parsed.sheetNames.length > 1 && (
                  <div className="settings-group">
                    <label>Worksheet</label>
                    <select
                      value={parsed.activeSheetIndex}
                      onChange={e => sourceFile && loadWorkbook(sourceFile, Number(e.target.value))}
                    >
                      {parsed.sheetNames.map((name, idx) => (
                        <option key={name} value={idx}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="settings-group">
                  <label>Header Row</label>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, parsed.totalGridRows)}
                    value={parsed.headerRowNumber}
                    onChange={e => {
                      const val = Math.max(1, Number(e.target.value) || 1);
                      if (sourceFile) loadWorkbook(sourceFile, parsed.activeSheetIndex, val);
                    }}
                  />
                </div>

                <div className="settings-group">
                  <label>Name Photos Using Column (Cert No.)</label>
                  <select value={certColIndex} onChange={e => setCertColIndex(Number(e.target.value))}>
                    {parsed.headers.map(h => (
                      <option key={h.colIndex} value={h.colIndex}>
                        {h.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="settings-group">
                  <label>ZIP Folder Name</label>
                  <input
                    type="text"
                    value={folderName}
                    onChange={e => setFolderName(e.target.value)}
                    placeholder="e.g. A_photos"
                  />
                </div>
              </div>

              <div className="extractor-actions-bar">
                <div className="extractor-stats">
                  <span className="extractor-stat-pill success">
                    <CheckCircle2 size={15} />
                    <strong>{matched.length}</strong> Photos Matched
                  </span>
                  <span className="extractor-stat-pill">
                    <strong>{parsed.dataRows.length}</strong> Data Rows
                  </span>
                  {unmatchedImages.length > 0 && (
                    <span className="extractor-stat-pill warn">
                      <strong>{unmatchedImages.length}</strong> Ignored / Unmatched Images
                    </span>
                  )}
                </div>

                <div className="extractor-action-buttons">
                  {onSendToStudio && matched.length > 0 && (
                    <button type="button" className="btn btn-secondary" onClick={handleUseInStudio}>
                      <span>Load into Studio</span>
                      <ArrowRight size={16} />
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={matched.length === 0 || isZipping}
                    onClick={handleDownloadZip}
                  >
                    {isZipping ? <RefreshCw size={18} className="spin" /> : <FolderDown size={18} />}
                    <span>{isZipping ? 'Creating ZIP...' : `Download ${sanitizeFileName(folderName) || 'photos'}.zip`}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Empty State if no embedded images found */}
            {matched.length === 0 ? (
              <div className="extractor-empty">
                <AlertCircle size={36} color="var(--accent-primary)" />
                <h3>No matched photos found</h3>
                <p>
                  {parsed.images.length === 0
                    ? 'This worksheet does not contain embedded drawing images in xl/media.'
                    : `Found ${parsed.images.length} image(s), but none matched rows below Header Row ${parsed.headerRowNumber} with a non-empty value in the selected column. Try adjusting the Header Row or Column above.`}
                </p>
              </div>
            ) : (
              <>
                {/* Search / Filter Bar */}
                <div className="extractor-search-bar">
                  <Search size={16} color="var(--text-muted)" />
                  <input
                    type="text"
                    placeholder={`Search ${matched.length} extracted photos by Cert No. or Name...`}
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                  />
                  <span className="extractor-folder-hint">
                    ZIP path: <code>{sanitizeFileName(folderName) || 'extracted_photos'}/&lt;cert_no&gt;.{matched[0]?.ext || 'jpeg'}</code>
                  </span>
                </div>

                {/* Extracted Photos Grid */}
                <div className="extractor-grid">
                  {filteredItems.map(item => (
                    <div key={item.id} className="extractor-photo-card">
                      <div className="extractor-photo-thumb">
                        <img src={item.previewUrl} alt={item.fileName} loading="lazy" />
                        <span className="extractor-row-badge">Row {item.rowNumber}</span>
                        <button
                          type="button"
                          className="extractor-single-dl"
                          title={`Download ${item.fileName}`}
                          onClick={() => handleDownloadSingle(item)}
                        >
                          <Download size={14} />
                        </button>
                      </div>
                      <div className="extractor-photo-meta">
                        <div className="extractor-cert-name" title={item.fileName}>
                          {item.fileName}
                        </div>
                        {item.subtitle && (
                          <div className="extractor-student-name" title={item.subtitle}>
                            {item.subtitle}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
};
