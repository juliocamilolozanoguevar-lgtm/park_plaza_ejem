import { Navigate, Route, Routes } from "react-router-dom";
import { AppLayout } from "./layouts/AppLayout";
import { useAuth } from "./context/AuthContext";
import { Login } from "./pages/Login";
import { Forbidden } from "./pages/Forbidden";
import { Dashboard } from "./modules/dashboard/Dashboard";
import { ClientsPage } from "./modules/clients/ClientsPage";
import { RoomsPage } from "./modules/rooms/RoomsPage";
import { ReservationsPage } from "./modules/reservations/ReservationsPage";
import { ReceptionPage } from "./modules/reception/ReceptionPage";
import { CheckInPage } from "./modules/reception/CheckInPage";
import { CheckOutPage } from "./modules/reception/CheckOutPage";
import { OrdersAreaPage } from "./modules/employees/OrdersAreaPage";
import { PoolPage } from "./modules/employees/PoolPage";
import { CleaningPage } from "./modules/employees/CleaningPage";
import { EventsPage } from "./modules/events/EventsPage";
import { InventoryPage } from "./modules/inventory/InventoryPage";
import { ReportsPage } from "./modules/reports/ReportsPage";
import { AdminResourcePage } from "./modules/admin/AdminResourcePage";
import { UsersPage } from "./modules/admin/UsersPage";
import { RolesPage } from "./modules/admin/RolesPage";
import { AdminCleaningPage } from "./modules/admin/AdminCleaningPage";
import { AdminBartenderPage } from "./modules/admin/AdminBartenderPage";
import { AdminRestaurantPage } from "./modules/admin/AdminRestaurantPage";
import { AdminMaintenancePage } from "./modules/admin/AdminMaintenancePage";
import { AccessControlPage } from "./modules/admin/AccessControlPage";
import { WorkforcePage } from "./modules/admin/WorkforcePage";
import { LoadingSpinner } from "./components/LoadingSpinner";
import { defaultRouteByRole, menuByRole, permissionForHref } from "./constants/menu";

const protectedRoutes = [
  ["/dashboard", "DASHBOARD:VER", <Dashboard />],
  ["/clientes", "CLIENTES:VER", <ClientsPage />],
  ["/habitaciones", "HABITACIONES:VER", <RoomsPage />],
  ["/reservas", "RESERVAS:VER", <ReservationsPage />],
  ["/checkin", "CHECK_IN:VER", <CheckInPage />],
  ["/checkout", "CHECK_OUT:VER", <CheckOutPage />],
  ["/recepcion", "RECEPCION:VER", <ReceptionPage />],
  ["/operaciones", "RECEPCION:CREAR", <AdminResourcePage type="operaciones" />],
  ["/consumos", "PEDIDOS:VER", <AdminResourcePage type="consumos" />],
  ["/restaurante/pedidos", "RESTAURANTE:VER", <OrdersAreaPage area="RESTAURANTE" />],
  ["/restaurante/cocina", "RESTAURANTE:VER", <OrdersAreaPage area="RESTAURANTE" />],
  ["/restaurante/preparacion", "RESTAURANTE:VER", <OrdersAreaPage area="RESTAURANTE" />],
  ["/restaurante/listos", "RESTAURANTE:VER", <OrdersAreaPage area="RESTAURANTE" />],
  ["/restaurante/entregados", "RESTAURANTE:VER", <OrdersAreaPage area="RESTAURANTE" />],
  ["/admin/restaurante/resumen", "RESTAURANTE:VER", <AdminRestaurantPage view="resumen" />],
  ["/admin/restaurante/pedidos", "RESTAURANTE:VER", <AdminRestaurantPage view="pedidos" />],
  ["/admin/restaurante/cocina", "RESTAURANTE:VER", <AdminRestaurantPage view="cocina" />],
  ["/admin/restaurante/preparando", "RESTAURANTE:VER", <AdminRestaurantPage view="preparando" />],
  ["/admin/restaurante/listos", "RESTAURANTE:VER", <AdminRestaurantPage view="listos" />],
  ["/admin/restaurante/entregados", "RESTAURANTE:VER", <AdminRestaurantPage view="entregados" />],
  ["/admin/restaurante/incidencias", "RESTAURANTE:VER", <AdminRestaurantPage view="incidencias" />],
  ["/bartender/pendientes", "BARTENDER:VER", <OrdersAreaPage area="BARTENDER" />],
  ["/bartender/preparando", "BARTENDER:VER", <OrdersAreaPage area="BARTENDER" />],
  ["/bartender/entregados", "BARTENDER:VER", <OrdersAreaPage area="BARTENDER" />],
  ["/admin/bartender/resumen", "BARTENDER:VER", <AdminBartenderPage view="resumen" />],
  ["/admin/bartender/pedidos", "BARTENDER:VER", <AdminBartenderPage view="pedidos" />],
  ["/admin/bartender/historial", "BARTENDER:VER", <AdminBartenderPage view="historial" />],
  ["/admin/bartender/incidencias", "BARTENDER:VER", <AdminBartenderPage view="incidencias" />],
  ["/piscina/ingresos", "RECEPCION:VER", <PoolPage />],
  ["/piscina/validar-qr", "RECEPCION:VER", <PoolPage />],
  ["/piscina/clientes-activos", "RECEPCION:VER", <PoolPage />],
  ["/piscina/reportes", "RECEPCION:VER", <PoolPage />],
  ["/eventos/calendario", "EVENTOS:VER", <EventsPage />],
  ["/eventos/reservas", "EVENTOS:VER", <EventsPage />],
  ["/eventos/terraza", "EVENTOS:VER", <EventsPage />],
  ["/eventos/mirador", "EVENTOS:VER", <EventsPage />],
  ["/eventos/contratos", "EVENTOS:VER", <AdminResourcePage type="contratos" />],
  ["/eventos/pagos", "PAGOS:VER", <AdminResourcePage type="pagosEventos" />],
  ["/cochera", "COCHERA:VER", <AdminResourcePage type="cochera" />],
  ["/limpieza/pendientes", "LIMPIEZA:VER", <CleaningPage />],
  ["/limpieza/finalizadas", "LIMPIEZA:VER", <CleaningPage />],
  ["/limpieza/evidencias", "LIMPIEZA:VER", <CleaningPage />],
  ["/limpieza/reportes", "LIMPIEZA:VER", <CleaningPage />],
  ["/admin/limpieza/resumen", "LIMPIEZA:VER", <AdminCleaningPage view="resumen" />],
  ["/admin/limpieza/pendientes", "LIMPIEZA:VER", <AdminCleaningPage view="pendientes" />],
  ["/admin/limpieza/finalizadas", "LIMPIEZA:VER", <AdminCleaningPage view="finalizadas" />],
  ["/admin/limpieza/evidencias", "LIMPIEZA:VER", <AdminCleaningPage view="evidencias" />],
  ["/admin/limpieza/incidencias", "LIMPIEZA:VER", <AdminCleaningPage view="incidencias" />],
  ["/incidencias", "REPORTES:VER", <AdminMaintenancePage view="resumen" />, ["ADMINISTRADOR", "RECEPCION"]],
  ["/incidencias/abiertas", "REPORTES:VER", <AdminMaintenancePage view="solicitudes" />, ["ADMINISTRADOR", "RECEPCION"]],
  ["/incidencias/seguimiento", "REPORTES:VER", <AdminMaintenancePage view="reparacion" />, ["ADMINISTRADOR", "RECEPCION"]],
  ["/incidencias/cerradas", "REPORTES:VER", <AdminMaintenancePage view="finalizados" />, ["ADMINISTRADOR", "RECEPCION"]],
  ["/inventario", "INVENTARIO:VER", <InventoryPage />],
  ["/inventario/kardex", "INVENTARIO:VER", <InventoryPage />],
  ["/compras", "COMPRAS:VER", <AdminResourcePage type="compras" />],
  ["/proveedores", "PROVEEDORES:VER", <AdminResourcePage type="proveedores" />],
  ["/pagos", "PAGOS:VER", <AdminResourcePage type="pagos" />],
  ["/facturacion", "FACTURACION:VER", <AdminResourcePage type="facturacion" />],
  ["/caja", "CAJA:VER", <AdminResourcePage type="caja" />],
  ["/usuarios", "USUARIOS:VER", <UsersPage />],
  ["/roles", "ROLES:VER", <RolesPage />],
  ["/reportes", "REPORTES:VER", <ReportsPage />, ["ADMINISTRADOR"]],
  ["/auditoria", "AUDITORIA:VER", <AdminResourcePage type="auditoria" />],
  ["/configuracion", "CONFIGURACION:VER", <AdminResourcePage type="configuracion" />]
  ,["/accesos", "ACCESOS:VER", <AccessControlPage />]
  ,["/empleados", "EMPLEADOS:VER", <WorkforcePage view="empleados" />]
  ,["/turnos", "TURNOS:VER", <WorkforcePage view="turnos" />]
  ,["/planilla", "TURNOS:VER", <WorkforcePage view="planilla" />]
];

export function App() {
  const { loading } = useAuth();
  if (loading) return <LoadingSpinner />;

  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/403" element={<Forbidden />} />
      <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
        <Route index element={<RoleRedirect />} />
        {protectedRoutes.map(([path, permission, element, roles]) => (
          <Route key={path} path={path} element={<RequirePermission permission={permission} roles={roles}>{element}</RequirePermission>} />
        ))}
      </Route>
      <Route path="*" element={<RoleRedirect />} />
    </Routes>
  );
}

function RoleRedirect() {
  const { user, hasPermission } = useAuth();
  const preferred = defaultRouteByRole[user?.role];
  if (preferred && hasPermission(permissionForHref(preferred))) return <Navigate to={preferred} replace />;
  const fallback = (menuByRole[user?.role] || []).find((item) => hasPermission(permissionForHref(item[1])));
  return <Navigate to={fallback?.[1] || "/403"} replace />;
}

function RequireAuth({ children }) {
  const { isAuthenticated } = useAuth();
  return isAuthenticated ? children : <Navigate to="/login" replace />;
}

function RequirePermission({ permission, roles, children }) {
  const { hasPermission, user } = useAuth();
  const roleAllowed = !roles?.length || roles.includes(user?.role);
  return roleAllowed && hasPermission(permission) ? children : <Forbidden />;
}

