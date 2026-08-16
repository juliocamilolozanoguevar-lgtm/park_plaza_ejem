import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { NavLink, useLocation } from "react-router-dom";
import { menuSectionsByRole, permissionForHref } from "../constants/menu";
import { useAuth } from "../context/AuthContext";
import logoParkPlaza from "../assets/park-plaza-logo.png";

export function Sidebar({ open, onClose }) {
  const { user, hasPermission } = useAuth();
  const location = useLocation();
  const sections = filterSectionsByPermission(menuSectionsByRole[user?.role] || [], hasPermission);
  const [expanded, setExpanded] = useState({});

  return (
    <aside className={`${open ? "translate-x-0" : "-translate-x-full"} fixed inset-y-0 left-0 z-40 flex w-72 flex-col bg-park-dark text-white transition-transform lg:translate-x-0`}>
      <div className="p-6">
        <div className="flex items-center gap-3">
          <img
            className="h-16 w-16 shrink-0 rounded-full border border-white/15 bg-black object-cover"
            src={logoParkPlaza}
            alt="Hotel Park Plaza"
          />
          <div>
            <p className="text-xs uppercase text-park-gold">Hotel</p>
            <h1 className="font-display text-2xl font-semibold uppercase leading-none text-park-gold">Park Plaza</h1>
            <p className="mt-2 text-xs font-bold uppercase text-white/75">ERP Hotelero</p>
          </div>
        </div>
        <div className="mt-4 rounded-card border border-white/10 bg-white/5 p-3">
          <p className="text-sm font-semibold text-white">{user?.firstName} {user?.lastName}</p>
          <p className="mt-1 text-xs font-bold uppercase text-park-gold">{user?.role}</p>
        </div>
      </div>

      <nav className="sidebar-scroll grid gap-5 overflow-y-auto px-4 pb-5">
        {sections.map((section) => (
          <div key={section.label}>
            <p className="mb-2 px-3 text-[11px] font-bold uppercase tracking-wide text-white/45">{section.label}</p>
            <div className="grid gap-1">
              {section.items.map((item) => Array.isArray(item) ? (
                <SidebarLink item={item} key={item[1]} onClose={onClose} />
              ) : (
                <SidebarGroup
                  expanded={expanded[item.href] ?? item.children?.some((child) => location.pathname === child[1])}
                  item={item}
                  key={item.href}
                  onClose={onClose}
                  onToggle={() => setExpanded((state) => ({ ...state, [item.href]: !(state[item.href] ?? item.children?.some((child) => location.pathname === child[1])) }))}
                />
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="mt-auto p-5 text-xs text-white/70">
        <strong className="block text-white">Hotel Park Plaza</strong>
        Sistema ERP v1.0.0
      </div>
    </aside>
  );
}

function SidebarLink({ item, onClose, child = false }) {
  const [label, href, Icon] = item;
  return (
    <NavLink
      to={href}
      onClick={onClose}
      className={({ isActive }) => `flex items-center gap-3 rounded-button px-3 py-2.5 text-sm font-semibold ${child ? "ml-6 py-2 text-xs" : ""} ${isActive ? "bg-park-gold text-park-black" : "text-white/82 hover:bg-white/10"}`}
    >
      <Icon size={child ? 15 : 18} />
      {label}
    </NavLink>
  );
}

function SidebarGroup({ item, expanded, onToggle, onClose }) {
  const Icon = item.icon;
  return (
    <div>
      <button
        className={`flex w-full items-center gap-3 rounded-button px-3 py-2.5 text-left text-sm font-semibold ${expanded ? "bg-white/10 text-white" : "text-white/82 hover:bg-white/10"}`}
        onClick={onToggle}
        type="button"
      >
        <Icon size={18} />
        <span className="flex-1">{item.label}</span>
        <ChevronDown className={`transition ${expanded ? "rotate-180" : ""}`} size={16} />
      </button>
      {expanded ? (
        <div className="mt-1 grid gap-1">
          {item.children.map((child) => <SidebarLink child item={child} key={child[1]} onClose={onClose} />)}
        </div>
      ) : null}
    </div>
  );
}

function filterSectionsByPermission(sections, hasPermission) {
  return sections
    .map((section) => ({
      ...section,
      items: section.items.map((item) => filterMenuItem(item, hasPermission)).filter(Boolean)
    }))
    .filter((section) => section.items.length > 0);
}

function filterMenuItem(item, hasPermission) {
  if (Array.isArray(item)) {
    const permission = permissionForHref(item[1]);
    return hasPermission(permission) ? item : null;
  }
  const children = (item.children || []).filter((child) => hasPermission(permissionForHref(child[1])));
  const ownAllowed = hasPermission(permissionForHref(item.href));
  if (!ownAllowed && !children.length) return null;
  return { ...item, children };
}