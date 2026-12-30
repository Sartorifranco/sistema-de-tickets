/**
 * Diseño institucional de los PDFs de Grupo BACAR (estilo sobrio).
 *
 * Uso típico:
 *   const doc = await createBrandedPdf({ title: 'Reporte General', subtitle: 'Del 01/12/2026 al 15/12/2026' });
 *   let y = PDF_LAYOUT.contentTop;
 *   y = drawKpiRow(doc, [{ label: 'Tickets', value: '214' }], y);
 *   y = drawSectionTitle(doc, 'Tickets por estado', y);
 *   autoTable(doc, brandedTable({ startY: y, head: [[...]], body: [...] }));
 *   y = afterTable(doc);
 *   finalizePdf(doc, 'reporte.pdf', { generatedBy: 'Nombre Apellido' });
 *
 * Encabezado (logo, título, subtítulo) y pie (fecha, usuario, "Página X de Y") se dibujan
 * en TODAS las páginas dentro de finalizePdf: el contenido tiene que respetar
 * PDF_LAYOUT.contentTop y PDF_LAYOUT.contentBottom (brandedTable ya lo hace).
 *
 * Fuente: helvetica (incluye acentos y ñ). No usar emojis ni caracteres fuera de latin1.
 */
import { jsPDF } from 'jspdf';
import type { UserOptions } from 'jspdf-autotable';

type RGB = [number, number, number];

export const PDF_COLORS: Record<'brand' | 'ink' | 'muted' | 'line' | 'zebra' | 'head' | 'card', RGB> = {
    brand: [220, 6, 52], // rojo del logo: solo acentos (línea del encabezado, barras de sección)
    ink: [33, 37, 41], // texto principal
    muted: [108, 117, 125], // texto secundario
    line: [222, 226, 230], // bordes y separadores
    zebra: [248, 249, 250], // filas alternadas
    head: [52, 58, 64], // encabezado de tablas
    card: [246, 247, 249], // fondo de tarjetas
};

export const PDF_LAYOUT = {
    marginX: 14,
    contentTop: 32,
    /** distancia desde el borde inferior donde termina el contenido */
    contentBottom: 20,
    logoPath: '/images/logo-bacar-recortado.png',
    /** proporción del logo recortado (600 x 182) */
    logoRatio: 600 / 182,
    logoHeight: 9,
};

const HEADER_META = new WeakMap<jsPDF, { title: string; subtitle?: string }>();
let logoPromise: Promise<string | null> | null = null;

function loadLogo(): Promise<string | null> {
    if (!logoPromise) {
        logoPromise = fetch(PDF_LAYOUT.logoPath)
            .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
            .then(
                (blob) =>
                    new Promise<string>((resolve, reject) => {
                        const reader = new FileReader();
                        reader.onload = () => resolve(String(reader.result));
                        reader.onerror = () => reject(reader.error);
                        reader.readAsDataURL(blob);
                    })
            )
            .catch(() => null); // sin logo el PDF igual se genera
    }
    return logoPromise;
}

const LOGO_DATA = new WeakMap<jsPDF, string | null>();

export interface BrandedPdfOptions {
    title: string;
    subtitle?: string;
    orientation?: 'portrait' | 'landscape';
}

/** Crea un A4 con el diseño de Bacar. El contenido arranca en PDF_LAYOUT.contentTop. */
export async function createBrandedPdf(opts: BrandedPdfOptions): Promise<jsPDF> {
    const doc = new jsPDF({ orientation: opts.orientation ?? 'portrait', unit: 'mm', format: 'a4' });
    doc.setFont('helvetica', 'normal');
    HEADER_META.set(doc, { title: opts.title, subtitle: opts.subtitle });
    LOGO_DATA.set(doc, await loadLogo());
    return doc;
}

export const pageWidth = (doc: jsPDF) => doc.internal.pageSize.getWidth();
export const pageHeight = (doc: jsPDF) => doc.internal.pageSize.getHeight();
export const contentWidth = (doc: jsPDF) => pageWidth(doc) - PDF_LAYOUT.marginX * 2;
const contentLimit = (doc: jsPDF) => pageHeight(doc) - PDF_LAYOUT.contentBottom;

/** Si no entran `needed` mm desde `y`, agrega una página y devuelve el nuevo y. */
export function ensureSpace(doc: jsPDF, y: number, needed: number): number {
    if (y + needed <= contentLimit(doc)) return y;
    doc.addPage();
    return PDF_LAYOUT.contentTop;
}

/** Título de sección con barra roja. Devuelve el y para lo que sigue. */
export function drawSectionTitle(doc: jsPDF, text: string, y: number): number {
    y = ensureSpace(doc, y, 18); // no dejar un título solo al pie de la hoja
    doc.setFillColor(...PDF_COLORS.brand);
    doc.rect(PDF_LAYOUT.marginX, y - 3.6, 1.2, 4.8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...PDF_COLORS.ink);
    doc.text(text, PDF_LAYOUT.marginX + 3.5, y);
    doc.setFont('helvetica', 'normal');
    return y + 4;
}

/** Párrafo de texto secundario con corte de línea. Devuelve el y siguiente. */
export function drawNote(doc: jsPDF, text: string, y: number): number {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...PDF_COLORS.muted);
    const lines = doc.splitTextToSize(text, contentWidth(doc)) as string[];
    y = ensureSpace(doc, y, lines.length * 4.2);
    doc.text(lines, PDF_LAYOUT.marginX, y + 3);
    return y + lines.length * 4.2 + 2;
}

export interface KpiItem {
    label: string;
    value: string | number;
    /** texto chico debajo del valor (opcional) */
    hint?: string;
}

/** Fila de tarjetas de indicadores (hasta 5 por fila; más items pasan a otra fila). */
export function drawKpiRow(doc: jsPDF, items: KpiItem[], y: number): number {
    const perRow = Math.min(5, Math.max(1, items.length));
    const gap = 4;
    const w = (contentWidth(doc) - gap * (perRow - 1)) / perRow;
    const h = 20;
    for (let i = 0; i < items.length; i += perRow) {
        y = ensureSpace(doc, y, h + 4);
        const top = y;
        items.slice(i, i + perRow).forEach((it, j) => {
            const x = PDF_LAYOUT.marginX + j * (w + gap);
            const y = top;
            doc.setFillColor(...PDF_COLORS.card);
            doc.setDrawColor(...PDF_COLORS.line);
            doc.setLineWidth(0.2);
            doc.roundedRect(x, y, w, h, 1.5, 1.5, 'FD');
            doc.setFillColor(...PDF_COLORS.brand);
            doc.rect(x, y + 4, 0.9, h - 8, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(15);
            doc.setTextColor(...PDF_COLORS.ink);
            doc.text(String(it.value), x + 4.5, y + 9);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(...PDF_COLORS.muted);
            doc.text(it.label.toUpperCase(), x + 4.5, y + 14.2, { maxWidth: w - 6 });
            if (it.hint) {
                doc.setFontSize(7);
                doc.text(it.hint, x + 4.5, y + 17.6, { maxWidth: w - 6 });
            }
        });
        y += h + 4;
    }
    doc.setFont('helvetica', 'normal');
    return y + 2;
}

/**
 * Opciones de jspdf-autotable con el estilo de Bacar. Pasar lo propio de cada tabla
 * (startY, head, body, columnStyles...) y se combina con el estilo base.
 * Para números: columnStyles: { 1: { halign: 'right' } }.
 */
export function brandedTable(options: UserOptions): UserOptions {
    const base: UserOptions = {
        theme: 'plain',
        margin: {
            top: PDF_LAYOUT.contentTop,
            bottom: PDF_LAYOUT.contentBottom + 2,
            left: PDF_LAYOUT.marginX,
            right: PDF_LAYOUT.marginX,
        },
        styles: {
            font: 'helvetica',
            fontSize: 8.8,
            textColor: PDF_COLORS.ink,
            cellPadding: { top: 2.2, bottom: 2.2, left: 2.6, right: 2.6 },
            lineColor: PDF_COLORS.line,
            lineWidth: { bottom: 0.15 },
            valign: 'middle',
            overflow: 'linebreak',
        },
        headStyles: {
            fillColor: PDF_COLORS.head,
            textColor: [255, 255, 255],
            fontStyle: 'bold',
            fontSize: 8,
            lineWidth: 0,
        },
        alternateRowStyles: { fillColor: PDF_COLORS.zebra },
        footStyles: { fillColor: [255, 255, 255], textColor: PDF_COLORS.ink, fontStyle: 'bold' },
        showHead: 'everyPage',
        rowPageBreak: 'avoid',
    };
    const userParse = options.didParseCell;
    return {
        ...base,
        ...options,
        // El título de cada columna se alinea igual que su contenido (números a la derecha).
        didParseCell: (data) => {
            if (data.section === 'head') {
                const col = (options.columnStyles as Record<string | number, { halign?: string }> | undefined)?.[
                    data.column.index
                ];
                if (col?.halign) data.cell.styles.halign = col.halign as 'left' | 'center' | 'right';
            }
            userParse?.(data);
        },
        margin: { ...(base.margin as object), ...((options.margin as object) || {}) },
        styles: { ...base.styles, ...options.styles },
        headStyles: { ...base.headStyles, ...options.headStyles },
        alternateRowStyles: { ...base.alternateRowStyles, ...options.alternateRowStyles },
        footStyles: { ...base.footStyles, ...options.footStyles },
    };
}

/** y que sigue a la última tabla dibujada con autoTable, con aire. */
export function afterTable(doc: jsPDF, gap = 8): number {
    const last = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    return (last?.finalY ?? PDF_LAYOUT.contentTop) + gap;
}

/** Agrega una imagen (por ejemplo un gráfico) con ancho máximo, saltando de página si hace falta. */
export function drawImage(
    doc: jsPDF,
    dataUrl: string,
    y: number,
    sizePx: { width: number; height: number },
    maxWidthMm = contentWidth(doc),
    format: 'PNG' | 'JPEG' = 'PNG'
): number {
    const w = Math.min(maxWidthMm, contentWidth(doc));
    const h = (sizePx.height * w) / sizePx.width;
    y = ensureSpace(doc, y, h + 2);
    doc.addImage(dataUrl, format, PDF_LAYOUT.marginX, y, w, h, undefined, 'FAST');
    return y + h + 6;
}

function formatNow(d = new Date()): string {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function drawHeader(doc: jsPDF) {
    const meta = HEADER_META.get(doc) ?? { title: '' };
    const logo = LOGO_DATA.get(doc);
    const x = PDF_LAYOUT.marginX;
    const right = pageWidth(doc) - PDF_LAYOUT.marginX;
    if (logo) {
        const h = PDF_LAYOUT.logoHeight;
        doc.addImage(logo, 'PNG', x, 10, h * PDF_LAYOUT.logoRatio, h, 'bacar-logo', 'FAST');
    } else {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13);
        doc.setTextColor(...PDF_COLORS.brand);
        doc.text('Grupo BACAR', x, 17);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12.5);
    doc.setTextColor(...PDF_COLORS.ink);
    doc.text(meta.title, right, 14.5, { align: 'right' });
    if (meta.subtitle) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(...PDF_COLORS.muted);
        doc.text(meta.subtitle, right, 19.5, { align: 'right' });
    }
    doc.setDrawColor(...PDF_COLORS.brand);
    doc.setLineWidth(0.5);
    doc.line(x, 23.5, right, 23.5);
}

function drawFooter(doc: jsPDF, page: number, total: number, generatedBy?: string) {
    const x = PDF_LAYOUT.marginX;
    const right = pageWidth(doc) - PDF_LAYOUT.marginX;
    const y = pageHeight(doc) - 10;
    doc.setDrawColor(...PDF_COLORS.line);
    doc.setLineWidth(0.2);
    doc.line(x, y - 4.5, right, y - 4.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...PDF_COLORS.muted);
    const who = generatedBy ? ` por ${generatedBy}` : '';
    doc.text(`Grupo BACAR · Sistema de Tickets · Generado el ${formatNow()}${who}`, x, y);
    doc.text(`Página ${page} de ${total}`, right, y, { align: 'right' });
}

/** Dibuja encabezado y pie en todas las páginas y descarga el archivo. */
export function finalizePdf(doc: jsPDF, fileName: string, opts: { generatedBy?: string } = {}) {
    const total = doc.getNumberOfPages();
    for (let i = 1; i <= total; i++) {
        doc.setPage(i);
        drawHeader(doc);
        drawFooter(doc, i, total, opts.generatedBy);
    }
    doc.save(fileName);
}
