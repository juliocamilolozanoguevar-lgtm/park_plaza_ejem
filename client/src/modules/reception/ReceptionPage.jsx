import { Link } from "react-router-dom";
import { BedDouble, CalendarCheck, ConciergeBell, CreditCard, Eye, LogIn, LogOut, SunMedium, Users, Waves } from "lucide-react";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { MetricCard } from "../../components/MetricCard";
import { StatusBadge } from "../../components/StatusBadge";
import { useFetch } from "../../hooks/useFetch";
import { api } from "../../services/api";
import { Button, ModuleCard, PageHeader } from "../../components/ui";

export function ReceptionPage() {
  const { data, loading, error } = useFetch("/dashboard");
  const { data: reservations } = useFetch("/reservations", { initialData: [] });
  const { data: serviceBookings, reload: reloadServices } = useFetch("/service-bookings", { initialData: [] });
  const { data: serviceRequests, reload: reloadRequests } = useFetch("/reports?area=RECEPCION", { initialData: { reports: [] } });

  async function collectServiceBalance(item) { await api(`/service-bookings/${item.id}/pay`, { method: "POST", body: { amount: item.balance, method: "EFECTIVO" } }); reloadServices(); }
  async function resolveRequest(item) { await api(`/reports/${item.id}/status`, { method: "PATCH", body: { status: "RESUELTO" } }); reloadRequests(); }

  if (loading) return <LoadingSpinner />;
  if (error) return <p className="rounded-card bg-park-danger-soft p-4 font-semibold text-park-danger">{error.message}</p>;

  const metrics = data.metrics;
  const arrivals = (reservations || [])
    .filter((reservation) => isToday(reservation.checkInDate) && !reservation.stay)
    .slice(0, 5);
  const summary = [
    ["Reservas hoy", metrics.reservationsToday],
    ["Check-ins", metrics.checkInsToday],
    ["Check-outs", metrics.checkOutsToday],
    ["Habitaciones ocupadas", metrics.occupiedRooms],
    ["Habitaciones libres", metrics.availableRooms],
    ["Incidencias abiertas", metrics.incidentsOpen],
    ["Alta prioridad", metrics.incidentsHighPriority],
    ["Eventos proximos", data.upcomingEvents?.length || 0]
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Operacion diaria"
        title="Recepcion"
        description="Resumen operativo para gestionar llegadas, salidas, pagos pendientes y disponibilidad desde datos reales."
        actions={<Button as={Link} to="/reservas?nueva=1" variant="gold">Nueva reserva</Button>}
      />

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Llegadas hoy" value={metrics.reservationsToday} hint="reservas con entrada hoy" icon={CalendarCheck} />
        <MetricCard label="Check-ins hoy" value={metrics.checkInsToday} hint="huespedes registrados" icon={LogIn} />
        <MetricCard label="Check-outs hoy" value={metrics.checkOutsToday} hint="salidas completadas" icon={LogOut} tone="gold" />
        <MetricCard label="Habitaciones libres" value={metrics.availableRooms} hint="disponibles para venta" icon={BedDouble} />
      </section>

      <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <ModuleCard title="Buscar cliente" description="Consulta clientes por nombre, DNI o correo." href="/clientes" icon={Users} meta="Recepcion" />
        <ModuleCard title="Check-in" description="Confirma llegada y crea la estadia." href="/checkin" icon={LogIn} meta="Flujo guiado" />
        <ModuleCard title="Check-out" description="Revisa consumos, pagos y libera la habitacion a limpieza." href="/checkout" icon={LogOut} meta="Cierre" />
        <ModuleCard title="Registrar pago" description="Consulta movimientos y pagos operativos." href="/pagos" icon={CreditCard} meta="Caja" />
      </section>

      <section className="rounded-card border border-park-border bg-white p-5 shadow-card">
        <div className="flex flex-col gap-2 border-b border-park-border pb-4 sm:flex-row sm:items-center sm:justify-between"><div><h2 className="text-lg font-black text-park-dark">Reservas de experiencias</h2><p className="text-sm text-park-muted">Piscina, mirador y hospedaje creados por el cliente o atendidos en caja.</p></div><span className="rounded-full bg-park-green-soft px-3 py-1 text-xs font-black text-park-green">Sincronizado con pagos y QR</span></div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">{(serviceBookings || []).filter((item) => item.serviceCode !== "HOSPEDAJE").slice(0, 6).map((item) => { const Icon = item.serviceCode === "PISCINA" ? Waves : SunMedium; return <article className="rounded-xl border border-park-border bg-park-bg p-4" key={item.id}><div className="flex items-start justify-between gap-3"><span className="grid h-10 w-10 place-items-center rounded-lg bg-park-green-soft text-park-green"><Icon size={20}/></span><StatusBadge value={item.balance > 0 ? "PENDIENTE_PAGO" : item.status}/></div><h3 className="mt-3 font-black text-park-dark">{item.serviceCode} · {item.planName}</h3><p className="mt-1 text-sm text-park-muted">{item.client?.firstName} {item.client?.lastName} · {item.people} persona(s)</p><dl className="mt-3 grid grid-cols-2 gap-2 text-xs"><div><dt className="text-park-muted">Fecha y hora</dt><dd className="font-bold">{date(item.date)} · {item.slot}</dd></div><div><dt className="text-park-muted">Pago</dt><dd className="font-bold">S/ {item.paid} de S/ {item.total}</dd></div>{item.parkingSpace ? <div><dt className="text-park-muted">Cochera</dt><dd className="font-bold">{item.parkingSpace}</dd></div> : null}<div><dt className="text-park-muted">QR</dt><dd className="font-bold">{item.entitlement?.status || "PENDIENTE"}</dd></div></dl>{item.balance > 0 ? <Button className="mt-3 w-full" size="sm" variant="gold" onClick={() => collectServiceBalance(item)}>Cobrar saldo S/ {item.balance}</Button> : null}</article>; })}{!(serviceBookings || []).some((item) => item.serviceCode !== "HOSPEDAJE") ? <p className="col-span-full py-5 text-center text-sm text-park-muted">Todavía no hay reservas independientes de piscina o mirador.</p> : null}</div>
      </section>

      <section className="rounded-card border border-park-border bg-white p-5 shadow-card">
        <div className="flex flex-col gap-2 border-b border-park-border pb-4 sm:flex-row sm:items-center sm:justify-between"><div><h2 className="text-lg font-black text-park-dark">Solicitudes de huéspedes</h2><p className="text-sm text-park-muted">Conserjería y soporte recibidos desde el portal del cliente.</p></div><span className="rounded-full bg-park-gold-soft px-3 py-1 text-xs font-black text-park-dark">{(serviceRequests?.reports || []).filter((item) => item.status !== "RESUELTO").length} pendientes</span></div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">{(serviceRequests?.reports || []).filter((item) => item.status !== "RESUELTO").slice(0, 6).map((item) => <article className="rounded-xl border border-park-border bg-park-bg p-4" key={item.id}><div className="flex items-start justify-between gap-3"><span className="grid h-10 w-10 place-items-center rounded-lg bg-park-gold-soft text-park-dark"><ConciergeBell size={20}/></span><StatusBadge value={item.status}/></div><h3 className="mt-3 font-black text-park-dark">{item.type.replaceAll("_", " ")}</h3><p className="mt-1 text-sm text-park-muted">{item.description || "Sin detalle adicional"}</p><p className="mt-2 text-xs font-semibold text-park-muted">{item.location}</p><Button className="mt-3 w-full" size="sm" variant="secondary" onClick={() => resolveRequest(item)}>Marcar atendida</Button></article>)}{!(serviceRequests?.reports || []).some((item) => item.status !== "RESUELTO") ? <p className="col-span-full py-5 text-center text-sm text-park-muted">No hay solicitudes pendientes de conserjería.</p> : null}</div>
      </section>

      <section className="grid gap-4 xl:grid-cols-[1fr_280px]">
        <article className="rounded-card border border-park-border bg-white shadow-card">
          <div className="flex items-center justify-between border-b border-park-border px-5 py-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-park-dark">Proximas llegadas</h2>
              <p className="text-sm text-park-muted">Reservas con entrada programada para hoy.</p>
            </div>
            <Button as={Link} to="/checkin" size="sm" variant="secondary">Ver check-in</Button>
          </div>
          <div className="space-y-3 p-4 md:hidden">
            {arrivals.length ? arrivals.map((reservation) => <article className="rounded-xl border border-park-border bg-park-bg p-4" key={`mobile-${reservation.id}`}><div className="flex items-start justify-between gap-3"><div><p className="font-black text-park-black">{reservation.client?.firstName} {reservation.client?.lastName}</p><p className="text-xs text-park-muted">{reservation.code} · DNI {reservation.client?.documentNumber}</p></div><StatusBadge value={reservation.status}/></div><dl className="mt-3 grid grid-cols-2 gap-2 text-sm"><div><dt className="text-xs text-park-muted">Hora</dt><dd className="font-bold">{time(reservation.checkInDate)}</dd></div><div><dt className="text-xs text-park-muted">Habitación</dt><dd className="font-bold">{reservation.room?.number} · {reservation.room?.type?.name}</dd></div></dl><Button as={Link} to={`/checkin?search=${encodeURIComponent(reservation.code)}`} className="mt-3 w-full" size="sm" variant="secondary" icon={Eye}>Abrir check-in</Button></article>) : <p className="py-4 text-center text-sm text-park-muted">No hay llegadas pendientes para hoy.</p>}
          </div>
          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-park-bg text-xs uppercase text-park-muted">
                <tr>
                  {["Hora", "Huesped", "Habitacion", "Entrada", "Noches", "Estado", "Accion"].map((column) => (
                    <th className="px-5 py-3 font-bold" key={column}>{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-park-border">
                {arrivals.length ? arrivals.map((reservation) => (
                  <tr key={reservation.id}>
                    <td className="px-5 py-3 font-semibold">{time(reservation.checkInDate)}</td>
                    <td className="px-5 py-3">
                      <span className="block font-semibold text-park-black">{reservation.client?.firstName} {reservation.client?.lastName}</span>
                      <span className="text-xs text-park-muted">DNI {reservation.client?.documentNumber}</span>
                    </td>
                    <td className="px-5 py-3">
                      <span className="block font-semibold">{reservation.room?.number}</span>
                      <span className="text-xs text-park-muted">{reservation.room?.type?.name}</span>
                    </td>
                    <td className="px-5 py-3">{date(reservation.checkInDate)}</td>
                    <td className="px-5 py-3">{nights(reservation)}</td>
                    <td className="px-5 py-3"><StatusBadge value={reservation.status} /></td>
                    <td className="px-5 py-3">
                      <Button as={Link} to={`/checkin?search=${encodeURIComponent(reservation.code)}`} size="sm" variant="secondary" icon={Eye}>Abrir</Button>
                    </td>
                  </tr>
                )) : (
                  <tr>
                    <td className="px-5 py-6 text-center text-park-muted" colSpan={7}>No hay llegadas pendientes para hoy.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </article>

        <article className="rounded-card border border-park-border bg-white p-5 shadow-card">
          <h2 className="font-display text-lg font-semibold text-park-dark">Resumen del dia</h2>
          <dl className="mt-4 divide-y divide-park-border">
            {summary.map(([label, value]) => (
              <div className="flex items-center justify-between py-2 text-sm" key={label}>
                <dt className="text-park-muted">{label}</dt>
                <dd className={`font-semibold ${Number(value) > 0 && ["Incidencias abiertas", "Alta prioridad"].includes(label) ? "text-park-danger" : "text-park-black"}`}>{value || 0}</dd>
              </div>
            ))}
          </dl>
          <Button as={Link} to="/dashboard" className="mt-4 w-full" variant="secondary">Ver reporte completo</Button>
        </article>
      </section>
    </div>
  );
}

function isToday(value) {
  const dateValue = new Date(value);
  const now = new Date();
  return dateValue.getFullYear() === now.getFullYear() && dateValue.getMonth() === now.getMonth() && dateValue.getDate() === now.getDate();
}

function date(value) {
  return new Date(value).toLocaleDateString("es-PE");
}

function time(value) {
  return new Date(value).toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit" });
}

function nights(reservation) {
  const start = new Date(reservation.checkInDate);
  const end = new Date(reservation.checkOutDate);
  return Math.max(1, Math.round((end - start) / 86400000));
}
