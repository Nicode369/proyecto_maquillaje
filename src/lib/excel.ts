import writeExcelFile from 'write-excel-file/node';
import type { Cell, Row, SheetOptions } from 'write-excel-file/node';

export type TipoColumnaExcel = 'texto' | 'entero' | 'moneda' | 'fecha';

export interface ColumnaExcel {
  titulo: string;
  tipo?: TipoColumnaExcel;
  ancho?: number;
}

export type ValorExcel = string | number | null | undefined;

const ESTILO_CABECERA = {
  fontWeight: 'bold' as const,
  backgroundColor: '#f3c9d9',
  textColor: '#2a1b20',
  borderColor: '#e8a2b8',
  borderStyle: 'thin' as const,
  align: 'left' as const,
  alignVertical: 'center' as const,
  height: 22,
};

const FORMATO_MONEDA = '"$"#,##0';
const FORMATO_ENTERO = '#,##0';

function formatearFecha(valor: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(valor);
  if (!match) return valor;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function crearCelda(valor: ValorExcel, tipo: TipoColumnaExcel): Cell {
  if (valor === null || valor === undefined || valor === '') return null;

  if (tipo === 'moneda') {
    const numero = Number(valor);
    return {
      value: Number.isFinite(numero) ? numero : 0,
      type: Number,
      format: FORMATO_MONEDA,
      align: 'right',
    };
  }

  if (tipo === 'entero') {
    const numero = Number(valor);
    return {
      value: Number.isFinite(numero) ? Math.trunc(numero) : 0,
      type: Number,
      format: FORMATO_ENTERO,
      align: 'right',
    };
  }

  if (tipo === 'fecha') {
    return { value: formatearFecha(String(valor)), type: String, align: 'center' };
  }

  return { value: String(valor), type: String };
}

export interface OpcionesExcel {
  hoja: string;
  columnas: ColumnaExcel[];
  filas: ValorExcel[][];
}

export async function crearExcel({
  hoja,
  columnas,
  filas,
}: OpcionesExcel): Promise<Buffer> {
  const encabezado: Row = columnas.map((col) => ({
    value: col.titulo,
    ...ESTILO_CABECERA,
  }));

  const datos: Row[] = filas.map((fila) =>
    columnas.map((col, indice) => crearCelda(fila[indice], col.tipo ?? 'texto')),
  );

  const opciones: SheetOptions<Buffer> = {
    sheet: hoja,
    columns: columnas.map((col) => ({ width: col.ancho ?? 14 })),
    stickyRowsCount: 1,
  };

  return writeExcelFile([encabezado, ...datos], opciones).toBuffer();
}
