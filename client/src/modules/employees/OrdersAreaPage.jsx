import { useMemo, useState } from "react";
import { AlertTriangle, ChefHat, Clock, Eye, PackageCheck, X } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../../services/api";
import { useFetch } from "../../hooks/useFetch";
import { EmptyState } from "../../components/EmptyState";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { StatusBadge } from "../../components/StatusBadge";
import { Toast } from "../../components/Toast";
import { Button, PageHeader, Select as UiSelect } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";

const routeStatus = {
  "/restaurante/pedidos": "PENDIENTE",
  "/restaurante/cocina": "EN_COCINA",
  "/restaurante/preparacion": "PREPARANDO",
  "/restaurante/listos": "LISTO",
  "/restaurante/entregados": "ENTREGADO",
  "/bartender/pendientes": "PENDIENTE",
  "/bartender/preparando": "PREPARANDO",
  "/bartender/entregados": "ENTREGADO"
};

const nextStatus = {
  PENDIENTE: "EN_COCINA",
  EN_COCINA: "PREPARANDO",
  PREPARANDO: "LISTO",
  LISTO: "ENTREGADO"
};

export function OrdersAreaPage({ area }) {
  const { can } = useAuth();
  const canCreate = can(area, "CREAR");
  const canEdit = can(area, "EDITAR");
  const location = useLocation();
  const status = routeStatus[location.pathname];
  const endpoint = `${area === "BARTENDER" && location.pathname === "/bartender/preparando" ? "/bartender" : area === "BARTENDER" ? "/bartender" : "/restaurante"}${status && !(area === "BARTENDER" && location.pathname === "/bartender/preparando") ? `?status=${status}` : ""}`;
  const { data: orders, loading, reload } = useFetch(endpoint, { initialData: [] });
  const { data: products } = useFetch(`/reports/products?area=${area}`, { initialData: [] });
  const [toast, setToast] = useState("");
  const [reportOpen, setReportOpen] = useState(false);
  const [selected, setSelected] = useState(null);
  const [report, setReport] = useState({ type: "FALTA_INSUMO", priority: "MEDIA", description: "", productId: "" });
  const title = area === "BARTENDER" ? "BarTender" : "Restaurante";
  const statusLinks = area === "BARTENDER"
    ? [["PENDIENTE", "/bartender/pendientes"], ["PREPARANDO", "/bartender/preparando"], ["ENTREGADO", "/bartender/entregados"]]
    : [["PENDIENTE", "/restaurante/pedidos"], ["EN_COCINA", "/restaurante/cocina"], ["PREPARANDO", "/restaurante/preparacion"], ["LISTO", "/restaurante/listos"], ["ENTREGADO", "/restaurante/entregados"]];

  const counters = useMemo(() => {
    const list = orders || [];
    return {
      pending: list.filter((item) => item.status === "PENDIENTE").length,
      progress: list.filter((item) => ["EN_COCINA", "PREPARANDO", "LISTO"].includes(item.status)).length,
      delivered: list.filter((item) => item.status === "ENTREGADO").length
    };
  }, [orders]);

  const visibleOrders = useMemo(() => {
    if (area !== "BARTENDER" || location.pathname !== "/bartender/preparando") return orders || [];
    return (orders || []).filter((item) => ["PREPARANDO", "LISTO"].includes(item.status));
  }, [area, location.pathname, orders]);

  async function changeStatus(order, targetStatus) {
    await api(`${area === "BARTENDER" ? "/bartender" : "/restaurante"}/${order.id}/status`, {
      method: "PATCH",
      body: { status: targetStatus }
    });
    setToast(`Pedido ${order.code} actualizado.`);
    reload();
  }

  async function submitReport(event) {
    event.preventDefault();
    await api("/reports", { method: "POST", body: { ...report, area, productId: report.type === "FALTA_INSUMO" ? report.productId : null } });
    setToast("Reporte operativo registrado.");
    setReport({ type: "FALTA_INSUMO", priority: "MEDIA", description: "", productId: "" });
    setReportOpen(false);
  }

  if (loading) return <LoadingSpinner />;

  return (
    <div className="space-y-5">
      <Toast message={toast} onClose={() => setToast("")} />
      <PageHeader
        eyebrow={title}
        title="Pedidos conectados"
        description="Gestiona el flujo operativo de pedidos, preparacion, entrega y reportes por area."
        actions={canCreate ? <Button variant="gold" icon={AlertTriangle} type="button" onClick={() => setReportOpen(true)}>Reportar problema</Button> : null}
      />
      <section className="rounded-card border border-park-border bg-white p-5 shadow-card">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2">
            {statusLinks.map(([label, href]) => (
              <Link className={`rounded-button border px-3 py-2 text-xs font-black ${location.pathname === href ? "border-park-green bg-park-green text-white" : "border-park-border text-park-muted hover:text-park-green"}`} key={href} to={href}>
                {label.replaceAll("_", " ")}
              </Link>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-2 text-center text-xs font-black">
            <Metric label="Pendientes" value={counters.pending} icon={<Clock size={16} />} />
            <Metric label="Proceso" value={counters.progress} icon={<ChefHat size={16} />} />
            <Metric label="Entregados" value={counters.delivered} icon={<PackageCheck size={16} />} />
          </div>
        </div>
      </section>

      {!visibleOrders?.length ? <EmptyState title="Sin pedidos" description="No hay pedidos para este estado." /> : (
        <div className="grid gap-3 xl:grid-cols-2">
          {visibleOrders.map((order) => (
            <article key={order.id} className={`rounded-card border bg-white p-4 shadow-card ${orderUrgency(order) === "late" ? "border-red-300" : orderUrgency(order) === "warning" ? "border-amber-300" : "border-park-border"}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-black text-park-text">{order.code}</h3>
                  <p className="text-sm text-park-muted">Habitacion {order.roomId || "Area comun"} - S/ {Number(order.total).toFixed(2)}</p>
                  {order.scheduledFor ? <p className="mt-1 flex items-center gap-1 text-xs font-black text-sky-700"><Clock size={14} /> Programado para {formatDateTime(order.scheduledFor)}</p> : <p className={`mt-1 flex items-center gap-1 text-xs font-black ${orderUrgency(order) === "late" ? "text-red-700" : orderUrgency(order) === "warning" ? "text-amber-700" : "text-park-green"}`}><Clock size={14} /> {elapsedMinutes(order)} min transcurridos / meta {order.estimatedMinutes} min</p>}
                </div>
                <StatusBadge value={order.status} />
              </div>
              <div className="mt-4 space-y-2">
                {order.items.map((item) => (
                  <div key={item.id || item.menuItemId} className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
                    <div className="flex items-center justify-between"><span className="font-bold">{item.quantity} x {item.name}</span><span>S/ {(Number(item.price) * Number(item.quantity)).toFixed(2)}</span></div>
                    {item.recipe?.length ? <p className="mt-1 text-xs font-semibold text-park-muted">Insumos exactos: {item.recipe.map((line) => { const product = products.find((entry) => entry.id === line.inventoryId); return `${product?.name || `Producto ${line.inventoryId}`}: ${Number(line.quantity) * Number(item.quantity)} ${product?.unit || "un."}`; }).join(" · ")}</p> : null}
                  </div>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                {canEdit && nextOrderStatus(area, order.status) && (
                  <Button type="button" onClick={() => changeStatus(order, nextOrderStatus(area, order.status))}>
                    {orderActionLabel(area, order.status)}
                  </Button>
                )}
                {canEdit && order.status === "LISTO" && (
                  <Button type="button" variant="gold" onClick={() => changeStatus(order, "ENTREGADO")}>
                    {area === "RESTAURANTE" ? "Confirmar entrega" : "Entregar"}
                  </Button>
                )}
                {order.status === "ENTREGADO" && (
                  <Button type="button" variant="secondary" icon={Eye} onClick={() => setSelected(order)}>
                    Ver detalle
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {selected ? <OrderDetail order={selected} onClose={() => setSelected(null)} /> : null}
      {reportOpen && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-slate-950/30 p-4">
          <form className="w-full max-w-lg rounded-card bg-white p-5 shadow-drawer" onSubmit={submitReport}>
            <div className="mb-4 flex items-center justify-between"><h3 className="font-display text-xl font-semibold text-park-dark">Reportar problema</h3><Button type="button" variant="ghost" onClick={() => setReportOpen(false)}>Cerrar</Button></div>
            <div className="grid gap-3 md:grid-cols-2">
              <Select label="Tipo" value={report.type} onChange={(type) => setReport({ ...report, type })} options={["FALTA_INSUMO", "DANO_EQUIPO", "INCIDENCIA", "OTRO"]} />
              <Select label="Prioridad" value={report.priority} onChange={(priority) => setReport({ ...report, priority })} options={["BAJA", "MEDIA", "ALTA", "CRITICA"]} />
              {report.type === "FALTA_INSUMO" && <label className="block text-xs font-black uppercase text-park-muted md:col-span-2">Producto<select className="mt-1 h-11 w-full rounded-input border border-park-border px-3 text-sm font-normal normal-case text-park-text outline-none focus:border-park-green focus:ring-2 focus:ring-park-green/15" value={report.productId} onChange={(event) => setReport({ ...report, productId: event.target.value })}><option value="">Seleccionar producto</option>{products.map((product) => <option key={product.id} value={product.id}>{product.name} - Stock {Number(product.stock)}</option>)}</select></label>}
              <textarea className="min-h-24 rounded-input border border-park-border px-3 py-2 text-sm outline-none transition focus:border-park-green focus:ring-2 focus:ring-park-green/15 md:col-span-2" placeholder="Descripcion" value={report.description} onChange={(event) => setReport({ ...report, description: event.target.value })} required />
            </div>
            <div className="mt-5 flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setReportOpen(false)}>Cancelar</Button><Button>Guardar reporte</Button></div>
          </form>
        </div>
      )}
    </div>
  );
}

function nextOrderStatus(area, status) {
  if (area === "BARTENDER") {
    const flow = { PENDIENTE: "PREPARANDO", PREPARANDO: "LISTO" };
    return flow[status] || null;
  }
  return nextStatus[status] || null;
}

function orderActionLabel(area, status) {
  if (area === "BARTENDER" && status === "PENDIENTE") return "Iniciar preparacion";
  if (area === "RESTAURANTE" && status === "PENDIENTE") return "Aceptar pedido";
  if (area === "RESTAURANTE" && status === "EN_COCINA") return "Iniciar preparacion";
  if (area === "RESTAURANTE" && status === "PREPARANDO") return "Marcar como listo";
  if (status === "PREPARANDO") return "Pasar a LISTO";
  return `Pasar a ${nextOrderStatus(area, status)?.replaceAll("_", " ")}`;
}

function OrderDetail({ order, onClose }) {
  return (
    <div className="fixed inset-0 z-40 bg-slate-950/30 p-4">
      <aside className="ml-auto h-full max-w-md overflow-auto rounded-card bg-white p-5 shadow-drawer">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase text-park-gold">Detalle del pedido</p>
            <h3 className="font-sans text-xl font-black text-park-black">{order.code}</h3>
          </div>
          <button className="grid h-9 w-9 place-items-center rounded-button border border-park-border text-park-muted hover:text-park-black" onClick={onClose} type="button"><X size={18} /></button>
        </div>
        <div className="mt-4"><StatusBadge value={order.status} /></div>
        <section className="mt-5 rounded-card border border-park-border bg-park-bg p-4">
          <h4 className="mb-3 text-xs font-black uppercase text-park-green">Informacion general</h4>
          <DetailRow label="Habitacion" value={order.stay?.room?.number || order.roomId || "Piscina"} />
          <DetailRow label="Producto" value={order.items?.map((item) => `${item.quantity} x ${item.name}`).join(", ")} />
          <DetailRow label="Total" value={`S/ ${Number(order.total).toFixed(2)}`} />
          <DetailRow label="Recibido" value={formatDateTime(order.createdAt)} />
          <DetailRow label="Programado" value={order.scheduledFor ? formatDateTime(order.scheduledFor) : null} />
          <DetailRow label="Actualizado" value={formatDateTime(order.updatedAt)} />
        </section>
        <section className="mt-4 rounded-card border border-park-border bg-white p-4">
          <h4 className="mb-3 text-xs font-black uppercase text-park-green">Historial del pedido</h4>
          {historyFor(order).map((item) => (
            <div className="flex gap-3 pb-3 last:pb-0" key={item}>
              <span className="mt-1 h-2.5 w-2.5 rounded-full bg-park-green" />
              <p className="text-sm font-semibold text-park-black">{item}</p>
            </div>
          ))}
        </section>
      </aside>
    </div>
  );
}

function DetailRow({ label, value }) {
  if (!value) return null;
  return <div className="mb-3 grid grid-cols-[110px_1fr] gap-3 text-sm last:mb-0"><span className="font-semibold text-park-muted">{label}</span><strong className="text-park-black">{value}</strong></div>;
}

function historyFor(order) {
  const steps = ["Pedido recibido"];
  if (["PREPARANDO", "LISTO", "ENTREGADO"].includes(order.status)) steps.push("Preparacion iniciada");
  if (["LISTO", "ENTREGADO"].includes(order.status)) steps.push("Marcado como listo");
  if (order.status === "ENTREGADO") steps.push("Pedido entregado");
  return steps;
}

function formatDateTime(value) {
  if (!value) return null;
  return new Date(value).toLocaleString("es-PE");
}

function Metric({ label, value, icon }) {
  return (
    <div className="rounded-card border border-park-border bg-park-bg px-3 py-2">
      <div className="flex items-center justify-center gap-1 text-park-green">{icon}<span>{value}</span></div>
      <span className="text-park-muted">{label}</span>
    </div>
  );
}

function elapsedMinutes(order) {
  return Math.max(0, Math.floor((Date.now() - new Date(order.createdAt).getTime()) / 60000));
}

function orderUrgency(order) {
  if (["ENTREGADO", "CANCELADO"].includes(order.status)) return "ok";
  const ratio = elapsedMinutes(order) / Math.max(1, Number(order.estimatedMinutes || 15));
  if (ratio >= 1) return "late";
  if (ratio >= 0.75) return "warning";
  return "ok";
}

function Select({ label, value, onChange, options }) {
  return <UiSelect label={label} value={value} onChange={(event) => onChange(event.target.value)}>{options.map((option) => <option key={option} value={option}>{option.replaceAll("_", " ")}</option>)}</UiSelect>;
}
