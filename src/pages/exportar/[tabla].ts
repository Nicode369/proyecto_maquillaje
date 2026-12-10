import type { APIRoute } from 'astro';
import { crearExcel, type ColumnaExcel, type ValorExcel } from '../../lib/excel';
import { hoyISO } from '../../lib/format';
import { listClientes } from '../../lib/queries/clientes';
import { listGastos } from '../../lib/queries/gastos';
import { listProductos } from '../../lib/queries/productos';
import { listAbonosExport, listVentas } from '../../lib/queries/ventas';

const SIN_LIMITE = 1_000_000;

const TIPO_XLSX =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

interface Exportacion {
  hoja: string;
  columnas: ColumnaExcel[];
  filas: ValorExcel[][];
}

export const GET: APIRoute = async ({ params, url }) => {
  const tabla = params.tabla ?? '';
  const mes = url.searchParams.get('mes')?.trim() || undefined;
  const categoria = url.searchParams.get('categoria')?.trim() || undefined;
  const clienteId = url.searchParams.get('cliente')?.trim() || undefined;
  const q = url.searchParams.get('q')?.trim() || undefined;
  const stockBajo = url.searchParams.get('stock') === 'bajo';
  const inactivos = url.searchParams.get('inactivos') === '1';

  let exportacion: Exportacion;

  if (tabla === 'ventas') {
    const filas = await listVentas({ mes, clienteId, q, limit: SIN_LIMITE });
    exportacion = {
      hoja: 'Ventas',
      columnas: [
        { titulo: 'ID', ancho: 8 },
        { titulo: 'Fecha', tipo: 'fecha', ancho: 11 },
        { titulo: 'Clienta', ancho: 24 },
        { titulo: 'Método de pago', ancho: 16 },
        { titulo: 'Ítems', tipo: 'entero', ancho: 7 },
        { titulo: 'Descuento', tipo: 'moneda', ancho: 12 },
        { titulo: 'Total', tipo: 'moneda', ancho: 13 },
        { titulo: 'Crédito', ancho: 8 },
        { titulo: 'Abonado', tipo: 'moneda', ancho: 12 },
        { titulo: 'Saldo', tipo: 'moneda', ancho: 12 },
        { titulo: 'Estado', ancho: 18 },
        { titulo: 'Notas', ancho: 30 },
      ],
      filas: filas.map((v) => [
        v.id,
        v.fecha,
        v.cliente_nombre ?? '',
        v.metodo_pago,
        v.num_items,
        v.descuento,
        v.total,
        v.credito ? 'Sí' : 'No',
        v.credito ? Math.max(v.total - v.saldo, 0) : v.total,
        v.credito ? v.saldo : 0,
        v.anulada
          ? 'Anulada'
          : v.credito
            ? v.saldo > 0
              ? 'Crédito pendiente'
              : 'Crédito pagada'
            : 'Contado',
        v.notas ?? '',
      ]),
    };
  } else if (tabla === 'gastos') {
    const filas = await listGastos({ mes, categoria, limit: SIN_LIMITE });
    exportacion = {
      hoja: 'Gastos',
      columnas: [
        { titulo: 'ID', ancho: 8 },
        { titulo: 'Fecha', tipo: 'fecha', ancho: 11 },
        { titulo: 'Categoría', ancho: 16 },
        { titulo: 'Descripción', ancho: 40 },
        { titulo: 'Monto', tipo: 'moneda', ancho: 13 },
      ],
      filas: filas.map((g) => [g.id, g.fecha, g.categoria, g.descripcion, g.monto]),
    };
  } else if (tabla === 'abonos') {
    const filas = await listAbonosExport({ mes, clienteId });
    exportacion = {
      hoja: 'Abonos',
      columnas: [
        { titulo: 'ID', ancho: 8 },
        { titulo: 'Fecha abono', tipo: 'fecha', ancho: 12 },
        { titulo: 'Venta ID', ancho: 10 },
        { titulo: 'Fecha venta', tipo: 'fecha', ancho: 12 },
        { titulo: 'Clienta', ancho: 24 },
        { titulo: 'Total venta', tipo: 'moneda', ancho: 13 },
        { titulo: 'Abono', tipo: 'moneda', ancho: 13 },
        { titulo: 'Notas', ancho: 30 },
      ],
      filas: filas.map((a) => [
        a.id,
        a.fecha,
        a.venta_id,
        a.venta_fecha,
        a.cliente_nombre ?? '',
        a.venta_total,
        a.monto,
        a.notas ?? '',
      ]),
    };
  } else if (tabla === 'clientas') {
    const filas = await listClientes(q);
    exportacion = {
      hoja: 'Clientas',
      columnas: [
        { titulo: 'ID', ancho: 8 },
        { titulo: 'Nombre', ancho: 24 },
        { titulo: 'Teléfono', ancho: 15 },
        { titulo: 'Correo', ancho: 26 },
        { titulo: 'Compras', tipo: 'entero', ancho: 9 },
        { titulo: 'Gasto acumulado', tipo: 'moneda', ancho: 16 },
        { titulo: 'Debe', tipo: 'moneda', ancho: 13 },
        { titulo: 'Última compra', tipo: 'fecha', ancho: 13 },
        { titulo: 'Notas', ancho: 30 },
        { titulo: 'Registrada', tipo: 'fecha', ancho: 13 },
      ],
      filas: filas.map((c) => [
        c.id,
        c.nombre,
        c.telefono ?? '',
        c.email ?? '',
        c.total_compras,
        c.gasto_acumulado,
        c.saldo,
        c.ultima_compra ?? '',
        c.notas ?? '',
        c.created_at,
      ]),
    };
  } else if (tabla === 'productos') {
    const filas = await listProductos({ q, categoria, stockBajo, inactivos });
    exportacion = {
      hoja: 'Productos',
      columnas: [
        { titulo: 'Nombre', ancho: 30 },
        { titulo: 'Marca', ancho: 16 },
        { titulo: 'Categoría', ancho: 16 },
        { titulo: 'Stock', tipo: 'entero', ancho: 8 },
        { titulo: 'Stock mínimo', tipo: 'entero', ancho: 12 },
        { titulo: 'Precio compra', tipo: 'moneda', ancho: 14 },
        { titulo: 'Precio venta', tipo: 'moneda', ancho: 14 },
        { titulo: 'Margen unitario', tipo: 'moneda', ancho: 15 },
      ],
      filas: filas.map((p) => [
        p.nombre,
        p.marca ?? '',
        p.categoria,
        p.stock,
        p.stock_minimo,
        p.precio_compra,
        p.precio_venta,
        p.precio_venta - p.precio_compra,
      ]),
    };
  } else {
    return new Response('Exportación no encontrada', { status: 404 });
  }

  const contenido = await crearExcel(exportacion);
  const sufijo = mes ? `-${mes}` : '';
  const archivo = `${tabla}${sufijo}-${hoyISO()}.xlsx`;

  return new Response(new Uint8Array(contenido), {
    headers: {
      'Content-Type': TIPO_XLSX,
      'Content-Disposition': `attachment; filename="${archivo}"`,
      'Cache-Control': 'no-store',
    },
  });
};
