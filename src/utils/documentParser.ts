import { unzipSync, inflateSync, unzlibSync } from 'fflate';
import * as CFB from 'cfb';

/**
 * 지원되는 문서 확장자 목록 (텍스트 + 워드 + 한글)
 */
export const SUPPORTED_SCRIPT_EXTENSIONS = ['.txt', '.md', '.docx', '.hwp', '.hwpx', '.json'];

export function isSupportedDocumentExtension(filename: string): boolean {
  const lower = filename.toLowerCase();
  return lower.endsWith('.docx') || lower.endsWith('.hwp') || lower.endsWith('.hwpx');
}

/**
 * XML 엔티티 디코딩 (브라우저/Node 환경 모두 호환)
 */
function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&');
}

/**
 * 추출된 텍스트의 줄바꿈 및 공백을 프롬프터 대본 형식으로 정돈
 */
function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 바이너리 데이터가 깨진 문자열로 에디터에 그대로 들어가는 것을 막는 안전 검사
 */
function looksLikeBinaryGarbage(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 2048);
  if (sampleLen === 0) return false;
  let nulCount = 0;
  let ctrlCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 0) {
      nulCount++;
    } else if (b < 0x09 || (b >= 0x0e && b < 0x20)) {
      ctrlCount++;
    }
  }
  return nulCount > 2 || ctrlCount / sampleLen > 0.12;
}

function hasZipMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
  );
}

function hasOle2Magic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  );
}

// =========================================================================
// 1. DOCX (Microsoft Word OpenXML) 파서
// =========================================================================

const DOCX_SKIP_NODES = new Set([
  'del',
  'delText',
  'instrText',
  'p',
  'pPr',
  'rPr',
  'tblPr',
  'tblGrid',
  'tcPr',
  'trPr',
  'drawing',
  'pict',
  'Fallback',
  'proofErr',
  'bookmarkStart',
  'bookmarkEnd',
]);

const TABLE_SPEAKER_HEADER_WORDS = new Set([
  '출연', '출연자', '출연진', '화자', '발표자', '진행', '진행자', '인물', '이름', '역할', 'speaker', 'cast',
]);

const TABLE_DIALOGUE_HEADER_WORDS = new Set([
  '대사', '내용', '멘트', '대본', '스크립트', '발언', '발언내용', '질문/답변', 'script', 'dialogue', 'text',
]);

const TABLE_HEADER_WORDS = new Set([
  ...TABLE_SPEAKER_HEADER_WORDS,
  ...TABLE_DIALOGUE_HEADER_WORDS,
  '구분', '비고', '시간', '순서', '번호', 'no', 'no.', 'scene', '화면', '자막', '자료', '연출', '타임코드',
]);

function isShortTableSpeakerCell(cellText: string): boolean {
  const t = cellText.trim();
  if (!t || t.length > 18) return false;
  if (/[.?!,;]/.test(t)) return false;
  if (/^\d+(?:[:.\-]\d+)*$/.test(t)) return false;
  if (TABLE_HEADER_WORDS.has(t.toLowerCase())) return false;
  return true;
}

function isTableIndexOrTimeCell(cellText: string): boolean {
  const t = cellText.trim();
  return /^(?:#?\d{1,3}\.?|\d{1,2}:\d{2}(?::\d{2})?(?:\s*[~\-]\s*\d{1,2}:\d{2})?|s#\d+|cut\s*\d+|#\d+)$/i.test(t);
}

interface TableColumnMapping {
  speakerCol: number;
  dialogueCol: number;
}

function detectTableHeaderColumns(rawCells: string[][]): {
  isHeaderRow: boolean;
  mapping?: TableColumnMapping;
} {
  const cellTexts = rawCells.map((ps) => ps.map((p) => p.trim()).filter(Boolean).join(' ').trim());
  const nonEmpty = cellTexts.filter(Boolean);
  if (nonEmpty.length === 0) return { isHeaderRow: false };

  const allHeaders = nonEmpty.every((t) => TABLE_HEADER_WORDS.has(t.toLowerCase()));
  if (!allHeaders) return { isHeaderRow: false };

  let speakerCol = -1;
  let dialogueCol = -1;
  cellTexts.forEach((t, idx) => {
    const lower = t.toLowerCase();
    if (speakerCol === -1 && TABLE_SPEAKER_HEADER_WORDS.has(lower)) speakerCol = idx;
    if (dialogueCol === -1 && TABLE_DIALOGUE_HEADER_WORDS.has(lower)) dialogueCol = idx;
  });

  return {
    isHeaderRow: true,
    mapping: speakerCol !== -1 && dialogueCol !== -1 ? { speakerCol, dialogueCol } : undefined,
  };
}

function formatTableRowCells(cellParagraphs: string[][], mapping?: TableColumnMapping): string[] {
  const cleanCells = cellParagraphs.map((ps) => ps.map((p) => p.trim()).filter(Boolean));
  const nonEmptyCells = cleanCells.filter((ps) => ps.length > 0);
  if (nonEmptyCells.length === 0) return [];

  if (detectTableHeaderColumns(cleanCells).isHeaderRow) {
    return [];
  }

  // 표 머리글에서 정확히 파악한 [출연자 열]과 [대사 열]이 있는 경우 (3열·4열 큐시트 표 완벽 지원)
  if (
    mapping &&
    cleanCells[mapping.speakerCol]?.length === 1 &&
    cleanCells[mapping.dialogueCol]?.length > 0 &&
    isShortTableSpeakerCell(cleanCells[mapping.speakerCol][0])
  ) {
    const speaker = cleanCells[mapping.speakerCol][0].replace(/[:：]+$/, '').trim();
    const dialogueParas = cleanCells[mapping.dialogueCol];
    return [`${speaker}: ${dialogueParas[0]}`, ...dialogueParas.slice(1)];
  }

  // 패턴 1: [출연자 | 대사] (2열 이상, 첫 열이 짧은 화자명이고 두 번째 열이 대사)
  if (
    nonEmptyCells.length >= 2 &&
    nonEmptyCells[0].length === 1 &&
    isShortTableSpeakerCell(nonEmptyCells[0][0])
  ) {
    const speaker = nonEmptyCells[0][0].replace(/[:：]+$/, '').trim();
    const firstLine = nonEmptyCells[1][0];
    const restLines = [
      ...nonEmptyCells[1].slice(1),
      ...nonEmptyCells.slice(2).flat(),
    ];
    return [`${speaker}: ${firstLine}`, ...restLines];
  }

  // 패턴 2: [순번/시간 | 출연자 | 대사] (3열 이상)
  if (
    nonEmptyCells.length >= 3 &&
    nonEmptyCells[0].length === 1 &&
    isTableIndexOrTimeCell(nonEmptyCells[0][0]) &&
    nonEmptyCells[1].length === 1 &&
    isShortTableSpeakerCell(nonEmptyCells[1][0])
  ) {
    const speaker = nonEmptyCells[1][0].replace(/[:：]+$/, '').trim();
    const firstLine = nonEmptyCells[2][0];
    const restLines = [
      ...nonEmptyCells[2].slice(1),
      ...nonEmptyCells.slice(3).flat(),
    ];
    return [`${speaker}: ${firstLine}`, ...restLines];
  }

  return nonEmptyCells.flat();
}

function extractParagraphsFromDocxXml(xmlText: string): string {
  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    const parseError = doc.getElementsByTagName('parsererror');
    if (parseError.length === 0) {
      const paragraphs: string[] = [];

      const collectInlineFromContainer = (node: Element, parts: string[]) => {
        for (let i = 0; i < node.childNodes.length; i++) {
          const child = node.childNodes[i];
          if (child.nodeType !== 1) continue;
          const el = child as Element;
          const local = el.localName;

          if (DOCX_SKIP_NODES.has(local)) {
            continue;
          }
          if (local === 't') {
            parts.push(el.textContent || '');
          } else if (local === 'tab') {
            parts.push(' ');
          } else if (local === 'br' || local === 'cr') {
            parts.push('\n');
          } else {
            collectInlineFromContainer(el, parts);
          }
        }
      };

      const extractParagraphText = (pEl: Element): string => {
        const parts: string[] = [];
        collectInlineFromContainer(pEl, parts);
        return parts.join('');
      };

      const walkBlockContainer = (container: Element) => {
        for (let i = 0; i < container.childNodes.length; i++) {
          const child = container.childNodes[i];
          if (child.nodeType !== 1) continue;
          const el = child as Element;
          const local = el.localName;

          if (local === 'p') {
            paragraphs.push(extractParagraphText(el));
          } else if (local === 'tbl') {
            // 표(Table) 행 단위로 머리글(출연자 열 / 대사 열)을 감지하여 정확히 추출
            let tableMapping: TableColumnMapping | undefined;
            for (let r = 0; r < el.childNodes.length; r++) {
              const rNode = el.childNodes[r];
              if (rNode.nodeType !== 1 || (rNode as Element).localName !== 'tr') continue;
              const rowEl = rNode as Element;
              const rowCells: string[][] = [];
              for (let c = 0; c < rowEl.childNodes.length; c++) {
                const cNode = rowEl.childNodes[c];
                if (cNode.nodeType !== 1 || (cNode as Element).localName !== 'tc') continue;
                const cellEl = cNode as Element;
                const cellParas: string[] = [];
                const cellPs = cellEl.getElementsByTagName('*');
                for (let k = 0; k < cellPs.length; k++) {
                  if (cellPs[k].localName === 'p') {
                    cellParas.push(extractParagraphText(cellPs[k]));
                  }
                }
                rowCells.push(cellParas);
              }
              const headerCheck = detectTableHeaderColumns(rowCells);
              if (headerCheck.isHeaderRow) {
                if (headerCheck.mapping) tableMapping = headerCheck.mapping;
                continue;
              }
              paragraphs.push(...formatTableRowCells(rowCells, tableMapping));
            }
          } else if (!DOCX_SKIP_NODES.has(local)) {
            walkBlockContainer(el);
          }
        }
      };

      const bodyElements = doc.getElementsByTagName('*');
      let bodyEl: Element | null = null;
      for (let i = 0; i < bodyElements.length; i++) {
        if (bodyElements[i].localName === 'body') {
          bodyEl = bodyElements[i];
          break;
        }
      }

      if (bodyEl) {
        walkBlockContainer(bodyEl);
      } else {
        for (let i = 0; i < bodyElements.length; i++) {
          if (bodyElements[i].localName === 'p') {
            paragraphs.push(extractParagraphText(bodyElements[i]));
          }
        }
      }

      return normalizeExtractedText(paragraphs.join('\n'));
    }
  }

  // Fallback XML parser (Node.js 단위 테스트 등 DOMParser 미지원 환경용)
  const cleaned = xmlText
    .replace(/<w:del\b[\s\S]*?<\/w:del>/gi, '')
    .replace(/<w:instrText\b[\s\S]*?<\/w:instrText>/gi, '')
    .replace(/<mc:Fallback\b[\s\S]*?<\/mc:Fallback>/gi, '');

  const paragraphs: string[] = [];
  const pRegex = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/gi;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = pRegex.exec(cleaned)) !== null) {
    const inner = pMatch[1]
      .replace(/<w:tab\b[^>]*\/>/gi, '<w:t> </w:t>')
      .replace(/<w:(?:br|cr)\b[^>]*\/>/gi, '\n');
    const parts: string[] = [];
    const tRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|(\n)/gi;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      if (tMatch[2]) {
        parts.push('\n');
      } else {
        parts.push(decodeXmlEntities(tMatch[1]));
      }
    }
    paragraphs.push(parts.join(''));
  }

  return normalizeExtractedText(paragraphs.join('\n'));
}

export function parseDocxBytes(bytes: Uint8Array): string {
  // 암호화된 DOCX(OLE2 컨테이너로 감싸짐) 감지
  if (hasOle2Magic(bytes)) {
    throw new Error(
      '암호(비밀번호)가 걸려 있거나 구버전 .doc 형식의 워드 파일입니다. 워드에서 암호를 해제한 일반 .docx로 저장한 뒤 불러와 주세요.'
    );
  }

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error(
      'DOCX 파일 압축을 해제할 수 없습니다. 손상되었거나 암호화된 워드 파일인지 확인해 주세요.'
    );
  }

  const docKey = Object.keys(files).find((k) => k.toLowerCase() === 'word/document.xml');
  if (!docKey) {
    // 혹시 HWPX가 .docx 이름으로 저장된 경우 자동 대응
    if (Object.keys(files).some((k) => /^Contents\/section\d+\.xml$/i.test(k))) {
      return parseHwpxBytes(bytes);
    }
    throw new Error('올바른 DOCX 문서가 아닙니다 (word/document.xml을 찾을 수 없습니다).');
  }

  const xmlText = new TextDecoder('utf-8').decode(files[docKey]);
  const extracted = extractParagraphsFromDocxXml(xmlText);
  if (!extracted) {
    throw new Error('DOCX 문서에서 추출할 텍스트가 없습니다.');
  }
  return extracted;
}

// =========================================================================
// 2. HWPX (최신 한글 XML ZIP) 파서
// =========================================================================

const HWPX_SKIP_NODES = new Set([
  'tbl',
  'p',
  'secPr',
  'ctrl',
  'linesegarray',
  'pPr',
  'pic',
  'rect',
  'polygon',
  'curve',
]);

function extractParagraphsFromHwpxSectionXml(xmlText: string): string {
  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    const parseError = doc.getElementsByTagName('parsererror');
    if (parseError.length === 0) {
      const paragraphs: string[] = [];

      const collectRunText = (node: Element, parts: string[], nestedTables?: Element[]) => {
        for (let i = 0; i < node.childNodes.length; i++) {
          const child = node.childNodes[i];
          if (child.nodeType !== 1) continue;
          const el = child as Element;
          const local = el.localName;

          if (local === 'tbl') {
            if (nestedTables) nestedTables.push(el);
            continue;
          }
          if (HWPX_SKIP_NODES.has(local)) {
            continue;
          }
          if (local === 't') {
            for (let j = 0; j < el.childNodes.length; j++) {
              const tChild = el.childNodes[j];
              if (tChild.nodeType === 3) {
                parts.push(tChild.textContent || '');
              } else if (tChild.nodeType === 1) {
                const tLocal = (tChild as Element).localName;
                if (tLocal === 'lineBreak') parts.push('\n');
                else if (tLocal === 'tab' || tLocal === 'fwSpace' || tLocal === 'nbSpace')
                  parts.push(' ');
                else if (tLocal === 'hyphen') parts.push('-');
              }
            }
          } else if (local === 'lineBreak') {
            parts.push('\n');
          } else if (local === 'tab' || local === 'fwSpace' || local === 'nbSpace') {
            parts.push(' ');
          } else {
            collectRunText(el, parts, nestedTables);
          }
        }
      };

      const extractTableLines = (tblEl: Element): string[] => {
        const lines: string[] = [];
        let tableMapping: TableColumnMapping | undefined;
        for (let r = 0; r < tblEl.childNodes.length; r++) {
          const rNode = tblEl.childNodes[r];
          if (rNode.nodeType !== 1 || (rNode as Element).localName !== 'tr') continue;
          const rowEl = rNode as Element;
          const rowCells: string[][] = [];
          for (let c = 0; c < rowEl.childNodes.length; c++) {
            const cNode = rowEl.childNodes[c];
            if (cNode.nodeType !== 1 || (cNode as Element).localName !== 'tc') continue;
            const cellEl = cNode as Element;
            const cellParas: string[] = [];
            const descendants = cellEl.getElementsByTagName('*');
            for (let k = 0; k < descendants.length; k++) {
              if (descendants[k].localName === 'p') {
                const parts: string[] = [];
                collectRunText(descendants[k], parts);
                const text = parts.join('').trim();
                if (text) cellParas.push(text);
              }
            }
            rowCells.push(cellParas);
          }
          const headerCheck = detectTableHeaderColumns(rowCells);
          if (headerCheck.isHeaderRow) {
            if (headerCheck.mapping) tableMapping = headerCheck.mapping;
            continue;
          }
          lines.push(...formatTableRowCells(rowCells, tableMapping));
        }
        return lines;
      };

      const root = doc.documentElement;
      const topParagraphs: Element[] = [];
      for (let i = 0; i < root.childNodes.length; i++) {
        const child = root.childNodes[i];
        if (child.nodeType === 1 && (child as Element).localName === 'p') {
          topParagraphs.push(child as Element);
        }
      }

      if (topParagraphs.length > 0) {
        for (const pEl of topParagraphs) {
          const parts: string[] = [];
          const nestedTables: Element[] = [];
          collectRunText(pEl, parts, nestedTables);
          const ownText = parts.join('');
          if (ownText.trim() || nestedTables.length === 0) {
            paragraphs.push(ownText);
          }
          for (const tbl of nestedTables) {
            paragraphs.push(...extractTableLines(tbl));
          }
        }
      } else {
        const allElements = doc.getElementsByTagName('*');
        for (let i = 0; i < allElements.length; i++) {
          const el = allElements[i];
          if (el.localName === 'p') {
            const parts: string[] = [];
            collectRunText(el, parts);
            paragraphs.push(parts.join(''));
          }
        }
      }

      return paragraphs.join('\n');
    }
  }

  // Fallback XML parser (Node.js 단위 테스트 등 DOMParser 미지원 환경용)
  const paragraphs: string[] = [];
  const pRegex = /<(?:[a-zA-Z0-9_-]+:)?p\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?p>/gi;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = pRegex.exec(xmlText)) !== null) {
    const inner = pMatch[1]
      .replace(/<(?:[a-zA-Z0-9_-]+:)?tbl\b[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?tbl>/gi, '')
      .replace(/<(?:[a-zA-Z0-9_-]+:)?lineBreak\b[^>]*\/>/gi, '\n')
      .replace(/<(?:[a-zA-Z0-9_-]+:)?(?:tab|fwSpace|nbSpace)\b[^>]*\/>/gi, ' ');

    const parts: string[] = [];
    const tRegex = /<(?:[a-zA-Z0-9_-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?t>/gi;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      const stripped = tMatch[1].replace(/<[^>]+>/g, '');
      parts.push(decodeXmlEntities(stripped));
    }
    paragraphs.push(parts.join(''));
  }
  return paragraphs.join('\n');
}

export function parseHwpxBytes(bytes: Uint8Array): string {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error(
      'HWPX 파일 압축을 해제할 수 없습니다. 암호화되거나 손상된 파일인지 확인해 주세요.'
    );
  }

  const sectionKeys = Object.keys(files)
    .filter((k) => /^Contents\/section\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const numA = parseInt(a.match(/section(\d+)\.xml$/i)?.[1] || '0', 10);
      const numB = parseInt(b.match(/section(\d+)\.xml$/i)?.[1] || '0', 10);
      return numA - numB;
    });

  if (sectionKeys.length === 0) {
    throw new Error('올바른 HWPX 문서가 아닙니다 (Contents/section0.xml을 찾을 수 없습니다).');
  }

  const decoder = new TextDecoder('utf-8');
  const sectionTexts = sectionKeys.map((key) =>
    extractParagraphsFromHwpxSectionXml(decoder.decode(files[key]))
  );

  const combined = normalizeExtractedText(sectionTexts.join('\n'));
  if (!combined) {
    throw new Error('HWPX 문서에서 추출할 텍스트가 없습니다.');
  }
  return combined;
}

// =========================================================================
// 3. HWP v5 바이너리 (OLE2/CFB) 및 HWPML XML 파서
// =========================================================================

// 한글 5.0 명세서: 16바이트(UTF-16 8단위)를 차지하는 확장/인라인 컨트롤 문자 코드
const HWP_EXTENDED_OR_INLINE_CONTROLS = new Set([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
]);

function decodeHwpParaTextRecord(data: Uint8Array, start: number, size: number): string {
  const end = Math.min(data.length, start + size);
  const chars: string[] = [];
  let offset = start;

  while (offset + 1 < end) {
    const code = data[offset] | (data[offset + 1] << 8);
    offset += 2;

    if (HWP_EXTENDED_OR_INLINE_CONTROLS.has(code)) {
      if (code === 9) {
        chars.push(' '); // TAB
      }
      // 남은 7개 UTF-16 코드 단위 (14바이트) 건너뛰기
      offset += 14;
      continue;
    }

    if (code === 0) {
      continue; // UNUSABLE
    } else if (code === 10) {
      chars.push('\n'); // LINE_BREAK
    } else if (code === 13) {
      continue; // PARA_BREAK
    } else if (code === 24) {
      chars.push('-'); // HYPHEN
    } else if (code === 30 || code === 31) {
      chars.push(' '); // NBSP / FIXED_WIDTH_SPACE
    } else if (code >= 32 && code !== 0xfeff && code !== 0xfffe && code !== 0xffff) {
      chars.push(String.fromCharCode(code));
    }
  }

  return chars.join('');
}

function parseHwpSectionStream(sectionBytes: Uint8Array, isCompressed: boolean): string[] {
  let raw = sectionBytes;
  if (isCompressed) {
    try {
      raw = inflateSync(sectionBytes);
    } catch {
      try {
        raw = unzlibSync(sectionBytes);
      } catch {
        // 압축 해제에 실패한 바이너리 스트림을 그대로 파싱하면 깨진 문자가 나오므로 건너뜀
        return [];
      }
    }
  }

  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const paragraphs: string[] = [];
  let offset = 0;

  while (offset + 4 <= raw.byteLength) {
    const header = view.getUint32(offset, true);
    offset += 4;

    const tagId = header & 0x3ff;
    let size = (header >>> 20) & 0xfff;
    if (size === 0xfff) {
      if (offset + 4 > raw.byteLength) break;
      size = view.getUint32(offset, true);
      offset += 4;
    }

    if (size < 0 || offset + size > raw.byteLength) {
      break;
    }

    // HWPTAG_PARA_TEXT = HWPTAG_BEGIN(16) + 51 = 67
    if (tagId === 67) {
      const text = decodeHwpParaTextRecord(raw, offset, size);
      paragraphs.push(text);
    }

    offset += size;
  }

  return paragraphs;
}

function decodeUtf16Le(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-16le').decode(bytes);
  } catch {
    let out = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8));
    }
    return out;
  }
}

function parseHwpmlXml(xmlText: string): string {
  const paragraphs: string[] = [];
  const pRegex = /<P\b[^>]*>([\s\S]*?)<\/P>/gi;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = pRegex.exec(xmlText)) !== null) {
    const parts: string[] = [];
    const charRegex = /<CHAR\b[^>]*>([\s\S]*?)<\/CHAR>/gi;
    let cMatch: RegExpExecArray | null;
    while ((cMatch = charRegex.exec(pMatch[1])) !== null) {
      parts.push(decodeXmlEntities(cMatch[1].replace(/<[^>]+>/g, '')));
    }
    paragraphs.push(parts.join(''));
  }
  const result = normalizeExtractedText(paragraphs.join('\n'));
  if (!result) {
    throw new Error('HWPML 문서에서 추출할 텍스트가 없습니다.');
  }
  return result;
}

export function parseHwpBytes(bytes: Uint8Array): string {
  // 1) ZIP 매직바이트(PK\x03\x04)인 경우: .hwpx 또는 .docx 파일이 .hwp 이름으로 저장된 케이스 자동 대응
  if (hasZipMagic(bytes)) {
    const files = unzipSync(bytes);
    if (Object.keys(files).some((k) => /^Contents\/section\d+\.xml$/i.test(k))) {
      return parseHwpxBytes(bytes);
    }
    if (Object.keys(files).some((k) => k.toLowerCase() === 'word/document.xml')) {
      return parseDocxBytes(bytes);
    }
  }

  // 2) HWPML(XML) 텍스트 형식인 경우
  const headAscii = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(0, 128))
    .trimStart();
  if (headAscii.startsWith('<?xml') || headAscii.startsWith('<HWPML')) {
    return parseHwpmlXml(new TextDecoder('utf-8').decode(bytes));
  }

  // 3) OLE2 / CFB (표준 한글 5.0 바이너리 .hwp)
  let container: CFB.CFB$Container;
  try {
    container = CFB.read(bytes, { type: 'array' });
  } catch {
    throw new Error(
      '지원하지 않는 구버전 HWP(3.0 이하)이거나 손상된 파일입니다. 한글에서 최신 .hwp 또는 .hwpx/.docx로 저장한 뒤 불러와 주세요.'
    );
  }

  const findEntry = (predicate: (fullPath: string) => boolean): CFB.CFB$Entry | null => {
    for (let i = 0; i < container.FullPaths.length; i++) {
      if (predicate(container.FullPaths[i])) {
        const entry = container.FileIndex[i];
        if (entry && entry.content) return entry;
      }
    }
    return null;
  };

  const fileHeaderEntry =
    findEntry((p) => /(?:^|\/)FileHeader$/i.test(p)) ||
    CFB.find(container, '/FileHeader') ||
    CFB.find(container, 'FileHeader');
  if (!fileHeaderEntry || !fileHeaderEntry.content) {
    throw new Error('올바른 한글(.hwp) 문서 형식이 아닙니다 (FileHeader를 찾을 수 없습니다).');
  }

  const headerBytes = new Uint8Array(fileHeaderEntry.content);
  const sig = new TextDecoder('ascii').decode(headerBytes.subarray(0, 17));
  if (!sig.startsWith('HWP Document File')) {
    throw new Error('표준 한글 5.0(.hwp) 문서가 아닙니다.');
  }

  const headerView = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength);
  const flags = headerBytes.length >= 40 ? headerView.getUint32(36, true) : 0;
  const isCompressed = (flags & 0x01) !== 0;
  const isEncrypted = (flags & 0x02) !== 0;
  const isDistributed = (flags & 0x04) !== 0;

  if (isEncrypted) {
    throw new Error(
      '암호(비밀번호)가 설정된 HWP 파일은 불러올 수 없습니다. 한글에서 암호를 해제한 뒤 다시 불러와 주세요.'
    );
  }

  // BodyText/Section0, Section1, ... 추출 (FullPaths/FileIndex 직접 매칭으로 루트 이름 변형에도 안전)
  const sectionEntries = container.FullPaths
    .map((path, idx) => ({ path, entry: container.FileIndex[idx] }))
    .filter(({ path, entry }) => /BodyText\/Section\d+$/i.test(path) && entry && entry.content)
    .sort((a, b) => {
      const numA = parseInt(a.path.match(/Section(\d+)$/i)?.[1] || '0', 10);
      const numB = parseInt(b.path.match(/Section(\d+)$/i)?.[1] || '0', 10);
      return numA - numB;
    });

  const allParagraphs: string[] = [];
  for (const { entry } of sectionEntries) {
    if (entry && entry.content) {
      const sectionBytes = new Uint8Array(entry.content);
      const paras = parseHwpSectionStream(sectionBytes, isCompressed);
      allParagraphs.push(...paras);
    }
  }

  const bodyText = normalizeExtractedText(allParagraphs.join('\n'));
  if (bodyText) {
    return bodyText;
  }

  if (isDistributed) {
    throw new Error(
      '배포용(읽기 전용) HWP 문서는 보안 암호화되어 있습니다. 한글에서 일반 .hwp 또는 .hwpx/.docx로 저장한 뒤 불러와 주세요.'
    );
  }

  // Fallback: PrvText 미리보기 스트림 확인
  const prvEntry =
    findEntry((p) => /(?:^|\/)PrvText$/i.test(p)) ||
    CFB.find(container, '/PrvText') ||
    CFB.find(container, 'PrvText');
  if (prvEntry && prvEntry.content) {
    const prvText = normalizeExtractedText(decodeUtf16Le(new Uint8Array(prvEntry.content)));
    if (prvText) {
      return prvText;
    }
  }

  throw new Error('HWP 문서에서 추출할 텍스트가 없습니다.');
}

// =========================================================================
// 4. 텍스트 인코딩 자동 판별 (UTF-8 / EUC-KR 한글 ANSI 지원)
// =========================================================================

function decodePlainTextBytes(bytes: Uint8Array): string {
  // UTF-16 BOM 감지
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return normalizeExtractedText(decodeUtf16Le(bytes.subarray(2)));
  }

  if (looksLikeBinaryGarbage(bytes)) {
    throw new Error(
      '읽을 수 없는 바이너리 파일입니다. 한글(.hwp, .hwpx), 워드(.docx), 또는 텍스트(.txt, .md) 파일을 선택해 주세요.'
    );
  }

  // 1차: 엄격한 UTF-8 디코딩 시도
  try {
    const utf8Text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return normalizeExtractedText(utf8Text);
  } catch {
    // 2차: 한국어 Windows ANSI(EUC-KR / CP949) 인코딩 자동 폴백
    try {
      const eucKrText = new TextDecoder('euc-kr').decode(bytes);
      return normalizeExtractedText(eucKrText);
    } catch {
      return normalizeExtractedText(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
    }
  }
}

// =========================================================================
// 5. 통합 파일 텍스트 추출기 (매직 바이트 우선 판별 + 확장자 폴백)
// =========================================================================

export async function extractTextFromDocumentFile(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const lower = file.name.trim().toLowerCase();

  // 1) 매직 바이트 우선 검사: 파일 이름/확장자에 관계없이 ZIP(DOCX/HWPX)과 OLE2(HWP)를 정확히 판별
  if (hasZipMagic(bytes)) {
    let zipEntries: Record<string, Uint8Array>;
    try {
      zipEntries = unzipSync(bytes);
    } catch {
      throw new Error('압축된 문서 파일(.docx/.hwpx)을 해제할 수 없습니다. 암호화되었거나 손상된 파일인지 확인해 주세요.');
    }
    const keys = Object.keys(zipEntries);
    if (keys.some((k) => k.toLowerCase() === 'word/document.xml')) {
      return parseDocxBytes(bytes);
    }
    if (keys.some((k) => /^Contents\/section\d+\.xml$/i.test(k))) {
      return parseHwpxBytes(bytes);
    }
    if (lower.endsWith('.docx')) return parseDocxBytes(bytes);
    if (lower.endsWith('.hwpx') || lower.endsWith('.hwp')) return parseHwpxBytes(bytes);
    throw new Error('지원하지 않는 ZIP 파일입니다. 워드(.docx) 또는 한글(.hwpx) 파일을 선택해 주세요.');
  }

  if (hasOle2Magic(bytes)) {
    // 표준 HWP 5.0 OLE2 또는 구버전 .doc / 암호화된 .docx 판별
    if (lower.endsWith('.docx') || lower.endsWith('.doc')) {
      return parseDocxBytes(bytes);
    }
    return parseHwpBytes(bytes);
  }

  // 2) 확장자 기반 분기 (HWPML XML 등 비-OLE2 HWP 포함)
  if (lower.endsWith('.hwp')) {
    return parseHwpBytes(bytes);
  }
  if (lower.endsWith('.hwpx')) {
    return parseHwpxBytes(bytes);
  }
  if (lower.endsWith('.docx')) {
    return parseDocxBytes(bytes);
  }

  // 3) 일반 텍스트 파일(.txt, .md 등) — UTF-8 및 한국어 ANSI(EUC-KR) 자동 지원 + 바이너리 깨짐 차단
  return decodePlainTextBytes(bytes);
}
