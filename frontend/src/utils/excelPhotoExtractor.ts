import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import * as XLSX from 'xlsx';

export interface SheetHeader {
  colIndex: number;
  label: string;
}

export interface SheetDataRow {
  rowNumber: number; // 1-based Excel row number
  rawCells: string[];
}

export interface RawSheetImage {
  rowNumber: number; // 1-based Excel row number
  colIndex: number;  // 0-based column index
  mediaPath: string;
  ext: string;
  blob: Blob;
  previewUrl: string;
}

export interface ParsedExcelWorkbook {
  fileName: string;
  sheetNames: string[];
  activeSheetIndex: number;
  headerRowNumber: number; // 1-based
  headers: SheetHeader[];
  dataRows: SheetDataRow[];
  images: RawSheetImage[];
  totalGridRows: number;
}

export interface MatchedPhotoItem {
  id: string;
  rowNumber: number;
  certNo: string;
  fileName: string;
  ext: string;
  blob: Blob;
  previewUrl: string;
  subtitle: string;
  rawCells: string[];
}

const EMU_PER_PT = 12700;

const getMimeType = (ext: string): string => {
  const e = ext.toLowerCase();
  if (e === 'jpg' || e === 'jpeg') return 'image/jpeg';
  if (e === 'png') return 'image/png';
  if (e === 'webp') return 'image/webp';
  if (e === 'gif') return 'image/gif';
  if (e === 'bmp') return 'image/bmp';
  return 'image/jpeg';
};

export const sanitizeFileName = (name: string): string => {
  return name
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, ' ');
};

/**
 * Resolve a relative relationship Target path inside an OOXML zip archive.
 */
const resolveZipPath = (baseDir: string, target: string): string => {
  if (target.startsWith('/')) {
    return target.slice(1);
  }
  const parts = (baseDir ? baseDir.split('/') : []).filter(Boolean);
  for (const seg of target.split('/')) {
    if (seg === '..') {
      parts.pop();
    } else if (seg && seg !== '.') {
      parts.push(seg);
    }
  }
  return parts.join('/');
};

/**
 * Helper to query elements by localName regardless of XML namespace prefix.
 */
const getElementsByLocalName = (parent: Element | Document, localName: string): Element[] => {
  const result: Element[] = [];
  const all = parent.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === localName) {
      result.push(all[i]);
    }
  }
  return result;
};

const getDirectChildByLocalName = (parent: Element, localName: string): Element | null => {
  for (let i = 0; i < parent.children.length; i++) {
    if (parent.children[i].localName === localName) {
      return parent.children[i];
    }
  }
  return null;
};

/**
 * Smartly detect the header row (1-based) in a sheet that may have title banners above the table.
 */
export const detectHeaderRow = (grid: string[][]): number => {
  const headerKeywords = ['CERT', 'NAME', 'STUDENT', 'DEPT', 'COURSE', 'PHOTO', 'ROLL', 'REG', 'S.NO', 'SNO', 'ID'];
  let bestRow = 1;
  let bestScore = -1;

  const limit = Math.min(grid.length, 25);
  for (let r = 0; r < limit; r++) {
    const row = grid[r];
    const nonEmpty = row.filter(v => v.trim().length > 0);
    if (nonEmpty.length < 2) continue;

    let score = nonEmpty.length;
    const upperJoined = nonEmpty.join(' ').toUpperCase();
    for (const kw of headerKeywords) {
      if (upperJoined.includes(kw)) score += 5;
    }

    // Penalize rows that look like a single merged banner title
    if (nonEmpty.length === 1) score = 0;

    if (score > bestScore) {
      bestScore = score;
      bestRow = r + 1;
    }
  }

  return bestRow;
};

/**
 * Pick the best column index for Certificate No. / filename.
 */
export const detectCertColumnIndex = (headers: SheetHeader[]): number => {
  const priorities = [
    (s: string) => s.includes('CERT') && s.includes('NO'),
    (s: string) => s.includes('CERTIFICATE'),
    (s: string) => s.includes('CERT'),
    (s: string) => s.includes('REG') && s.includes('NO'),
    (s: string) => s.includes('ROLL'),
    (s: string) => s === 'ID' || s.endsWith(' ID'),
    (s: string) => s.includes('NO') && !s.includes('S.NO') && !s.includes('DEPT'),
  ];

  for (const matcher of priorities) {
    const found = headers.find(h => matcher(h.label.toUpperCase().trim()));
    if (found) return found.colIndex;
  }
  return headers.length > 0 ? headers[0].colIndex : 0;
};

/**
 * Extract all sheet cell rows (1-based indexed) from a SheetJS worksheet.
 */
export const extractGridFromWorksheet = (ws: XLSX.WorkSheet): string[][] => {
  if (!ws || !ws['!ref']) return [];
  const range = XLSX.utils.decode_range(ws['!ref']);
  const grid: string[][] = [];

  for (let r = 0; r <= range.e.r; r++) {
    const rowArr: string[] = [];
    for (let c = 0; c <= range.e.c; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      const val = cell ? (cell.w !== undefined ? String(cell.w) : String(cell.v ?? '')) : '';
      rowArr.push(val.trim());
    }
    grid.push(rowArr);
  }
  return grid;
};

/**
 * Extract embedded images from an xlsx archive for the given sheet index (0-based),
 * mapping each drawing anchor's vertical midpoint to its true 1-based Excel row.
 */
const extractImagesForSheet = async (
  zip: JSZip,
  sheetIndex: number,
  totalGridRows: number
): Promise<RawSheetImage[]> => {
  const parser = new DOMParser();

  // 1. Resolve sheet XML path via workbook.xml and workbook.xml.rels
  let sheetXmlPath = `xl/worksheets/sheet${sheetIndex + 1}.xml`;
  const workbookXmlFile = zip.file('xl/workbook.xml');
  const workbookRelsFile = zip.file('xl/_rels/workbook.xml.rels');

  if (workbookXmlFile && workbookRelsFile) {
    const wbDoc = parser.parseFromString(await workbookXmlFile.async('text'), 'application/xml');
    const wbRelsDoc = parser.parseFromString(await workbookRelsFile.async('text'), 'application/xml');

    const sheets = getElementsByLocalName(wbDoc, 'sheet');
    const targetSheetEl = sheets[sheetIndex];
    if (targetSheetEl) {
      const rId =
        targetSheetEl.getAttribute('r:id') ||
        targetSheetEl.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');

      if (rId) {
        const rels = getElementsByLocalName(wbRelsDoc, 'Relationship');
        const matchedRel = rels.find(rel => rel.getAttribute('Id') === rId);
        const target = matchedRel?.getAttribute('Target');
        if (target) {
          sheetXmlPath = resolveZipPath('xl', target);
        }
      }
    }
  }

  const sheetXmlFile = zip.file(sheetXmlPath);
  if (!sheetXmlFile) return [];

  const sheetDoc = parser.parseFromString(await sheetXmlFile.async('text'), 'application/xml');

  // 2. Build cumulative Y bounds in EMUs from sheetFormatPr & <row ht="...">
  let defaultRowHeight = 15.0;
  const sheetFormatPr = getElementsByLocalName(sheetDoc, 'sheetFormatPr')[0];
  if (sheetFormatPr) {
    const defHt = parseFloat(sheetFormatPr.getAttribute('defaultRowHeight') || '');
    if (!isNaN(defHt) && defHt > 0) defaultRowHeight = defHt;
  }

  const rowHeights = new Map<number, number>();
  const rowEls = getElementsByLocalName(sheetDoc, 'row');
  let maxSheetRow = totalGridRows;

  for (const rowEl of rowEls) {
    const rNum = parseInt(rowEl.getAttribute('r') || '0', 10);
    if (rNum > maxSheetRow) maxSheetRow = rNum;
    const htAttr = rowEl.getAttribute('ht');
    if (htAttr) {
      const ht = parseFloat(htAttr);
      if (!isNaN(ht) && ht >= 0) {
        rowHeights.set(rNum, ht);
      }
    }
  }

  const rowCount = Math.max(maxSheetRow + 10, 100);
  const rowBounds: { rowNumber: number; startY: number; endY: number }[] = [];
  let currentY = 0;
  for (let r = 1; r <= rowCount; r++) {
    const ht = rowHeights.has(r) ? rowHeights.get(r)! : defaultRowHeight;
    const heightEmu = ht * EMU_PER_PT;
    rowBounds.push({ rowNumber: r, startY: currentY, endY: currentY + heightEmu });
    currentY += heightEmu;
  }

  const rowOffsetToEmu = (row0Idx: number, offsetEmu: number): number => {
    if (row0Idx >= 0 && row0Idx < rowBounds.length) {
      return rowBounds[row0Idx].startY + offsetEmu;
    }
    return currentY + offsetEmu;
  };

  const findRowAtEmuY = (yEmu: number): number => {
    for (const b of rowBounds) {
      if (yEmu >= b.startY && yEmu <= b.endY) {
        return b.rowNumber;
      }
    }
    return Math.max(1, Math.min(rowBounds.length, Math.round(yEmu / (defaultRowHeight * EMU_PER_PT)) + 1));
  };

  // 3. Locate drawing XML files referenced by sheetN.xml.rels
  const lastSlash = sheetXmlPath.lastIndexOf('/');
  const sheetDir = lastSlash >= 0 ? sheetXmlPath.slice(0, lastSlash) : '';
  const sheetFileName = lastSlash >= 0 ? sheetXmlPath.slice(lastSlash + 1) : sheetXmlPath;
  const sheetRelsPath = `${sheetDir}/_rels/${sheetFileName}.rels`;

  const images: RawSheetImage[] = [];
  const sheetRelsFile = zip.file(sheetRelsPath);

  if (sheetRelsFile) {
    const sheetRelsDoc = parser.parseFromString(await sheetRelsFile.async('text'), 'application/xml');
    const rels = getElementsByLocalName(sheetRelsDoc, 'Relationship');
    const drawingRels = rels.filter(r => (r.getAttribute('Type') || '').endsWith('/drawing'));

    for (const dRel of drawingRels) {
      const target = dRel.getAttribute('Target');
      if (!target) continue;
      const drawingPath = resolveZipPath(sheetDir, target);
      const drawingFile = zip.file(drawingPath);
      if (!drawingFile) continue;

      const dLastSlash = drawingPath.lastIndexOf('/');
      const drawingDir = dLastSlash >= 0 ? drawingPath.slice(0, dLastSlash) : '';
      const drawingName = dLastSlash >= 0 ? drawingPath.slice(dLastSlash + 1) : drawingPath;
      const drawingRelsPath = `${drawingDir}/_rels/${drawingName}.rels`;
      const drawingRelsFile = zip.file(drawingRelsPath);
      if (!drawingRelsFile) continue;

      const drawingRelsDoc = parser.parseFromString(await drawingRelsFile.async('text'), 'application/xml');
      const mediaRelMap = new Map<string, string>();
      for (const mRel of getElementsByLocalName(drawingRelsDoc, 'Relationship')) {
        const id = mRel.getAttribute('Id');
        const mTarget = mRel.getAttribute('Target');
        if (id && mTarget) {
          mediaRelMap.set(id, resolveZipPath(drawingDir, mTarget));
        }
      }

      const drawingDoc = parser.parseFromString(await drawingFile.async('text'), 'application/xml');
      const rootEl = drawingDoc.documentElement;

      for (let i = 0; i < rootEl.children.length; i++) {
        const anchor = rootEl.children[i];
        const anchorType = anchor.localName;
        if (anchorType !== 'twoCellAnchor' && anchorType !== 'oneCellAnchor' && anchorType !== 'absoluteAnchor') {
          continue;
        }

        const blips = getElementsByLocalName(anchor, 'blip');
        if (blips.length === 0) continue;

        const blip = blips[0];
        const embedId =
          blip.getAttribute('r:embed') ||
          blip.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed');
        if (!embedId) continue;

        const mediaPath = mediaRelMap.get(embedId);
        if (!mediaPath) continue;
        const mediaZipFile = zip.file(mediaPath);
        if (!mediaZipFile) continue;

        let midY = 0;
        let colIndex = 0;

        if (anchorType === 'twoCellAnchor') {
          const fromEl = getDirectChildByLocalName(anchor, 'from');
          const toEl = getDirectChildByLocalName(anchor, 'to');
          if (!fromEl || !toEl) continue;

          const fCol = parseInt(getDirectChildByLocalName(fromEl, 'col')?.textContent || '0', 10);
          const fRow = parseInt(getDirectChildByLocalName(fromEl, 'row')?.textContent || '0', 10);
          const fOff = parseInt(getDirectChildByLocalName(fromEl, 'rowOff')?.textContent || '0', 10);
          const tRow = parseInt(getDirectChildByLocalName(toEl, 'row')?.textContent || '0', 10);
          const tOff = parseInt(getDirectChildByLocalName(toEl, 'rowOff')?.textContent || '0', 10);

          const y1 = rowOffsetToEmu(fRow, fOff);
          const y2 = rowOffsetToEmu(tRow, tOff);
          midY = (y1 + y2) / 2;
          colIndex = fCol;
        } else if (anchorType === 'oneCellAnchor') {
          const fromEl = getDirectChildByLocalName(anchor, 'from');
          if (!fromEl) continue;

          const fCol = parseInt(getDirectChildByLocalName(fromEl, 'col')?.textContent || '0', 10);
          const fRow = parseInt(getDirectChildByLocalName(fromEl, 'row')?.textContent || '0', 10);
          const fOff = parseInt(getDirectChildByLocalName(fromEl, 'rowOff')?.textContent || '0', 10);
          const extEl = getDirectChildByLocalName(anchor, 'ext') || getElementsByLocalName(anchor, 'ext')[0];
          const cy = parseInt(extEl?.getAttribute('cy') || '0', 10);

          const y1 = rowOffsetToEmu(fRow, fOff);
          midY = y1 + cy / 2;
          colIndex = fCol;
        } else {
          const posEl = getDirectChildByLocalName(anchor, 'pos');
          const extEl = getDirectChildByLocalName(anchor, 'ext');
          const y1 = parseInt(posEl?.getAttribute('y') || '0', 10);
          const cy = parseInt(extEl?.getAttribute('cy') || '0', 10);
          midY = y1 + cy / 2;
        }

        const matchedRowNumber = findRowAtEmuY(midY);
        const dotIdx = mediaPath.lastIndexOf('.');
        const ext = dotIdx >= 0 ? mediaPath.slice(dotIdx + 1).toLowerCase() : 'jpeg';
        const rawBlob = await mediaZipFile.async('blob');
        const blob = new Blob([rawBlob], { type: getMimeType(ext) });
        const previewUrl = URL.createObjectURL(blob);

        images.push({
          rowNumber: matchedRowNumber,
          colIndex,
          mediaPath,
          ext,
          blob,
          previewUrl,
        });
      }
    }
  }

  images.sort((a, b) => a.rowNumber - b.rowNumber || a.colIndex - b.colIndex);
  return images;
};

/**
 * Parse an uploaded Excel file for both tabular rows and embedded photos.
 */
export const inspectExcelForPhotos = async (
  file: File,
  sheetIndex = 0,
  overrideHeaderRow?: number
): Promise<ParsedExcelWorkbook> => {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const sheetNames = workbook.SheetNames;

  if (sheetNames.length === 0) {
    throw new Error('The uploaded Excel file contains no sheets.');
  }

  const safeSheetIdx = Math.max(0, Math.min(sheetNames.length - 1, sheetIndex));
  const ws = workbook.Sheets[sheetNames[safeSheetIdx]];
  const grid = extractGridFromWorksheet(ws);

  const headerRowNumber =
    overrideHeaderRow && overrideHeaderRow >= 1 && overrideHeaderRow <= grid.length
      ? overrideHeaderRow
      : detectHeaderRow(grid);

  const headerCells = grid[headerRowNumber - 1] || [];
  const headers: SheetHeader[] = [];
  headerCells.forEach((label, colIndex) => {
    if (label.trim().length > 0) {
      headers.push({ colIndex, label: label.trim() });
    }
  });

  // Fallback if chosen header row is blank
  if (headers.length === 0 && grid.length > 0) {
    const maxCols = Math.max(...grid.map(r => r.length));
    for (let c = 0; c < maxCols; c++) {
      headers.push({ colIndex: c, label: XLSX.utils.encode_col(c) });
    }
  }

  const dataRows: SheetDataRow[] = [];
  for (let r = headerRowNumber; r < grid.length; r++) {
    const cells = grid[r];
    if (cells.some(c => c.trim().length > 0)) {
      dataRows.push({
        rowNumber: r + 1,
        rawCells: cells,
      });
    }
  }

  const zip = await JSZip.loadAsync(buffer);
  const images = await extractImagesForSheet(zip, safeSheetIdx, grid.length);

  return {
    fileName: file.name,
    sheetNames,
    activeSheetIndex: safeSheetIdx,
    headerRowNumber,
    headers,
    dataRows,
    images,
    totalGridRows: grid.length,
  };
};

/**
 * Pair extracted images with Excel rows and name each file using the selected Cert No. column.
 */
export const matchPhotosWithCertNumbers = (
  parsed: ParsedExcelWorkbook,
  certColIndex: number,
  nameColIndex?: number
): { matched: MatchedPhotoItem[]; unmatchedImages: RawSheetImage[] } => {
  const rowMap = new Map<number, SheetDataRow>();
  for (const row of parsed.dataRows) {
    rowMap.set(row.rowNumber, row);
  }

  const nameCounts = new Map<string, number>();
  const matched: MatchedPhotoItem[] = [];
  const unmatchedImages: RawSheetImage[] = [];

  for (const img of parsed.images) {
    const row = rowMap.get(img.rowNumber);
    if (!row || img.rowNumber <= parsed.headerRowNumber) {
      unmatchedImages.push(img);
      continue;
    }

    const rawCert = (row.rawCells[certColIndex] || '').trim();
    if (!rawCert) {
      unmatchedImages.push(img);
      continue;
    }

    const baseName = sanitizeFileName(rawCert);
    const count = (nameCounts.get(baseName.toUpperCase()) || 0) + 1;
    nameCounts.set(baseName.toUpperCase(), count);

    const finalBase = count > 1 ? `${baseName}_${count}` : baseName;
    const fileName = `${finalBase}.${img.ext}`;

    const subtitle =
      nameColIndex !== undefined && nameColIndex >= 0 && row.rawCells[nameColIndex]
        ? row.rawCells[nameColIndex]
        : row.rawCells.find((v, idx) => idx !== certColIndex && v.trim().length > 0 && isNaN(Number(v))) || '';

    matched.push({
      id: `${img.rowNumber}-${finalBase}`,
      rowNumber: img.rowNumber,
      certNo: rawCert,
      fileName,
      ext: img.ext,
      blob: img.blob,
      previewUrl: img.previewUrl,
      subtitle,
      rawCells: row.rawCells,
    });
  }

  return { matched, unmatchedImages };
};

/**
 * Package all matched photos inside a folder inside a ZIP archive and download it.
 */
export const downloadPhotosFolderZip = async (
  items: MatchedPhotoItem[],
  folderName: string
): Promise<void> => {
  if (items.length === 0) return;
  const cleanFolder = sanitizeFileName(folderName) || 'extracted_photos';
  const zip = new JSZip();
  const folder = zip.folder(cleanFolder);

  if (!folder) {
    throw new Error('Failed to create folder inside ZIP archive.');
  }

  for (const item of items) {
    folder.file(item.fileName, item.blob);
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  saveAs(zipBlob, `${cleanFolder}.zip`);
};
