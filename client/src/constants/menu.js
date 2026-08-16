import {
  BarChart3,
  BedDouble,
  CalendarCheck,
  Car,
  ChefHat,
  CheckCircle2,
  ClipboardCheck,
  Coffee,
  DollarSign,
  FileText,
  LayoutDashboard,
  LockKeyhole,
  Package,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  UserCog,
  Users,
  Waves,
  Wine,
  Wrench
  ,ScanLine
  ,ContactRound
  ,CalendarClock
} from "lucide-react";

export const menuSectionsByRole = {
  ADMINISTRADOR: [
    {
      label: "Principal",
      items: [
        ["Dashboard", "/dashboard", LayoutDashboard],
        ["Recepcion", "/recepcion", ClipboardCheck]
      ]
    },
    {
      label: "Alojamiento",
      items: [
        ["Reservas", "/reservas", CalendarCheck],
        ["Clientes", "/clientes", Users],
        ["Habitaciones", "/habitaciones", BedDouble],
        ["Check-in", "/checkin", ShieldCheck],
        ["Check-out", "/checkout", Receipt]
      ]
    },
    {
      label: "Operaciones",
      items: [
        {
          label: "Restaurante",
          href: "/admin/restaurante/resumen",
          icon: ChefHat,
          children: [
            ["Resumen", "/admin/restaurante/resumen", BarChart3],
            ["Pedidos", "/admin/restaurante/pedidos", Receipt],
            ["En cocina", "/admin/restaurante/cocina", ChefHat],
            ["Preparando", "/admin/restaurante/preparando", ClipboardCheck],
            ["Listos", "/admin/restaurante/listos", Package],
            ["Entregados", "/admin/restaurante/entregados", Receipt],
            ["Incidencias", "/admin/restaurante/incidencias", FileText]
          ]
        },
        {
          label: "Bartender",
          href: "/admin/bartender/resumen",
          icon: Wine,
          children: [
            ["Resumen", "/admin/bartender/resumen", BarChart3],
            ["Pedidos", "/admin/bartender/pedidos", Receipt],
            ["Historial", "/admin/bartender/historial", FileText],
            ["Incidencias", "/admin/bartender/incidencias", FileText]
          ]
        },
        {
          label: "Limpieza",
          href: "/admin/limpieza/resumen",
          icon: ClipboardCheck,
          children: [
            ["Resumen", "/admin/limpieza/resumen", BarChart3],
            ["Pendientes", "/admin/limpieza/pendientes", ClipboardCheck],
            ["Finalizadas", "/admin/limpieza/finalizadas", BedDouble],
            ["Evidencias", "/admin/limpieza/evidencias", FileText],
            ["Incidencias", "/admin/limpieza/incidencias", FileText]
          ]
        },
        ["Eventos", "/eventos/calendario", Sparkles],
        ["Cochera", "/cochera", Car],
        {
          label: "Incidencias y proveedor",
          href: "/incidencias",
          icon: Wrench,
          children: [
            ["Resumen", "/incidencias", BarChart3],
            ["Abiertas", "/incidencias/abiertas", FileText],
            ["En seguimiento", "/incidencias/seguimiento", Wrench],
            ["Cerradas", "/incidencias/cerradas", CheckCircle2]
          ]
        }
      ]
    },
    {
      label: "Administracion",
      items: [
        ["Inventario", "/inventario", Package],
        ["Compras", "/compras", ShoppingCart],
        ["Proveedores", "/proveedores", Coffee],
        ["Pagos", "/pagos", DollarSign],
        ["Facturacion", "/facturacion", FileText],
        ["Caja General", "/caja", DollarSign],
        ["Reportes", "/reportes", BarChart3]
        ,["Control de accesos", "/accesos", ScanLine]
        ,["Empleados", "/empleados", ContactRound]
        ,["Turnos rotativos", "/turnos", CalendarClock]
        ,["Planilla semanal", "/planilla", DollarSign]
      ]
    },
    {
      label: "Sistema",
      items: [
        ["Usuarios", "/usuarios", UserCog],
        ["Roles y permisos", "/roles", LockKeyhole],
        ["Auditoria", "/auditoria", FileText],
        ["Configuracion", "/configuracion", Settings]
      ]
    }
  ],
  RECEPCION: [
    {
      label: "Recepcion",
      items: [
        ["Inicio", "/recepcion", LayoutDashboard]
      ]
    },
    {
      label: "Operacion",
      items: [
        ["Clientes", "/clientes", Users],
        ["Reservas", "/reservas", CalendarCheck],
        ["Habitaciones", "/habitaciones", BedDouble],
        ["Check-in", "/checkin", ShieldCheck],
        ["Check-out", "/checkout", Receipt]
      ]
    },
    {
      label: "Servicios",
      items: [
        ["Consumos", "/consumos", Receipt],
        ["Cochera", "/cochera", Car],
        ["Eventos", "/eventos/calendario", Sparkles],
        ["Control de piscina", "/piscina/ingresos", Waves]
        ,["Incidencias y soporte", "/incidencias", Wrench]
      ]
    },
    {
      label: "Caja",
      items: [
        ["Pagos", "/pagos", DollarSign],
        ["Facturacion", "/facturacion", FileText]
      ]
    }
  ],
  RESTAURANTE: [
    {
      label: "Restaurante",
      items: [
        ["Pedidos", "/restaurante/pedidos", ChefHat],
        ["Cocina", "/restaurante/cocina", Coffee],
        ["Preparacion", "/restaurante/preparacion", ClipboardCheck],
        ["Listos", "/restaurante/listos", Package],
        ["Entregados", "/restaurante/entregados", Receipt],
        ["Inventario y producción", "/inventario", Package]
      ]
    }
  ],
  BARTENDER: [
    {
      label: "Bartender",
      items: [
        ["Pedidos Pendientes", "/bartender/pendientes", Wine],
        ["Preparando", "/bartender/preparando", ClipboardCheck],
        ["Entregados", "/bartender/entregados", Receipt],
        ["Inventario y mermas", "/inventario", Package]
      ]
    }
  ],
  LIMPIEZA: [
    {
      label: "Limpieza",
      items: [
        ["Habitaciones Pendientes", "/limpieza/pendientes", ClipboardCheck],
        ["Finalizadas", "/limpieza/finalizadas", BedDouble],
        ["Evidencias", "/limpieza/evidencias", FileText]
      ]
    }
  ]
};

function flattenItems(items) {
  return items.flatMap((item) => {
    if (Array.isArray(item)) return [item];
    return [[item.label, item.href, item.icon], ...(item.children || [])];
  });
}

export const menuByRole = Object.fromEntries(
  Object.entries(menuSectionsByRole).map(([role, sections]) => [role, sections.flatMap((section) => flattenItems(section.items))])
);

export const routeTitles = Object.fromEntries(
  Object.values(menuSectionsByRole).flatMap((sections) => sections.flatMap((section) => flattenItems(section.items).map(([label, href]) => [href, label])))
);

export const defaultRouteByRole = {
  ADMINISTRADOR: "/dashboard",
  RECEPCION: "/recepcion",
  RESTAURANTE: "/restaurante/pedidos",
  BARTENDER: "/bartender/pendientes",
  LIMPIEZA: "/limpieza/pendientes"
};

export function permissionForHref(href) {
  if (!href) return null;
  if (href.startsWith("/admin/restaurante") || href.startsWith("/restaurante")) return "RESTAURANTE:VER";
  if (href.startsWith("/admin/bartender") || href.startsWith("/bartender")) return "BARTENDER:VER";
  if (href.startsWith("/admin/limpieza") || href.startsWith("/limpieza")) return "LIMPIEZA:VER";
  if (href.startsWith("/incidencias")) return "REPORTES:VER";
  if (href.startsWith("/piscina")) return "RECEPCION:VER";
  if (href.startsWith("/eventos")) return "EVENTOS:VER";
  if (href.startsWith("/cochera")) return "COCHERA:VER";
  if (href.startsWith("/clientes")) return "CLIENTES:VER";
  if (href.startsWith("/habitaciones")) return "HABITACIONES:VER";
  if (href.startsWith("/reservas")) return "RESERVAS:VER";
  if (href.startsWith("/checkin")) return "CHECK_IN:VER";
  if (href.startsWith("/checkout")) return "CHECK_OUT:VER";
  if (href.startsWith("/recepcion")) return "RECEPCION:VER";
  if (href.startsWith("/consumos") || href.startsWith("/operaciones")) return "PEDIDOS:VER";
  if (href.startsWith("/inventario")) return "INVENTARIO:VER";
  if (href.startsWith("/compras")) return "COMPRAS:VER";
  if (href.startsWith("/proveedores")) return "PROVEEDORES:VER";
  if (href.startsWith("/pagos")) return "PAGOS:VER";
  if (href.startsWith("/facturacion")) return "FACTURACION:VER";
  if (href.startsWith("/caja")) return "CAJA:VER";
  if (href.startsWith("/usuarios")) return "USUARIOS:VER";
  if (href.startsWith("/roles")) return "ROLES:VER";
  if (href.startsWith("/reportes")) return "REPORTES:VER";
  if (href.startsWith("/auditoria")) return "AUDITORIA:VER";
  if (href.startsWith("/configuracion")) return "CONFIGURACION:VER";
  if (href.startsWith("/dashboard")) return "DASHBOARD:VER";
  if (href.startsWith("/accesos")) return "ACCESOS:VER";
  if (href.startsWith("/empleados")) return "EMPLEADOS:VER";
  if (href.startsWith("/turnos") || href.startsWith("/planilla")) return "TURNOS:VER";
  return null;
}
