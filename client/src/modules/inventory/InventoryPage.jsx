import { useMemo, useState } from "react";
import { Boxes, CheckCircle2, ClipboardList, Factory, Minus, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { useLocation } from "react-router-dom";
import { api } from "../../services/api";
import { useFetch } from "../../hooks/useFetch";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { StatusBadge } from "../../components/StatusBadge";
import { Table } from "../../components/Table";
import { Toast } from "../../components/Toast";
import { Input as UiInput, PageHeader, Select as UiSelect, Tabs } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";

const emptyProduct = { name: "", categoryId: "", area: "RESTAURANTE", unit: "unidad", stock: 0, minStock: 0, cost: 0, price: 0 };
const emptyMove = { productId: "", quantity: "", cost: "", reason: "", reference: "" };

export function InventoryPage() {
  const location = useLocation();
  const { user } = useAuth();
  const isKardex = location.pathname.includes("kardex");
  const fixedArea = ["RESTAURANTE", "BARTENDER"].includes(user?.role) ? user.role : null;
  const [area, setArea] = useState(fixedArea || "RESTAURANTE");
  const [view, setView] = useState(isKardex ? "KARDEX" : "STOCK");
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [stockStatus, setStockStatus] = useState("");
  const [movementType, setMovementType] = useState("");
  const [productForm, setProductForm] = useState(emptyProduct);
  const [moveForm, setMoveForm] = useState(emptyMove);
  const [mode, setMode] = useState("");
  const [toast, setToast] = useState("");
  const [productionForm, setProductionForm] = useState({ menuItemId: "", portions: 1 });
  const [wasteForm, setWasteForm] = useState({ productId: "", quantity: "", reason: "VENCIMIENTO", detail: "" });
  const productQuery = `/inventory?area=${area}${search ? `&search=${encodeURIComponent(search)}` : ""}${categoryId ? `&categoryId=${categoryId}` : ""}${stockStatus ? `&status=${stockStatus}` : ""}`;
  const { data: products, loading, reload } = useFetch(productQuery, { initialData: [] });
  const { data: summary, reload: reloadSummary } = useFetch(`/inventory/summary?area=${area}`, { initialData: { totalProducts: 0, lowStock: 0, noStock: 0, value: 0 } });
  const { data: categories } = useFetch("/inventory/categories", { initialData: [] });
  const movementQuery = `/inventory/movements?area=${area}${moveForm.productId ? `&productId=${moveForm.productId}` : ""}${movementType ? `&type=${movementType}` : ""}`;
  const { data: movements, reload: reloadMovements } = useFetch(movementQuery, { initialData: [] });
  const { data: production, reload: reloadProduction } = useFetch(`/inventory/production-dashboard?area=${area}`, { initialData: { metrics: {}, recipes: [], products: [], productions: [], waste: [], closing: null } });

  const selectedProduct = useMemo(() => products?.find((product) => String(product.id) === String(moveForm.productId)), [products, moveForm.productId]);

  async function createProduct(event) {
    event.preventDefault();
    await api("/products", { method: "POST", body: { ...productForm, area } });
    setToast("Producto registrado.");
    setProductForm(emptyProduct);
    setMode("");
    reload();
    reloadSummary();
  }

  async function movement(event) {
    event.preventDefault();
    const endpoint = mode === "ENTRADA" ? "/inventory/entries" : mode === "SALIDA" ? "/inventory/exits" : "/inventory/adjustments";
    await api(endpoint, { method: "POST", body: moveForm });
    setToast("Movimiento registrado.");
    setMoveForm(emptyMove);
    setMode("");
    reload();
    reloadSummary();
    reloadMovements();
  }

  async function registerProduction(event) {
    event.preventDefault();
    await api("/inventory/productions", { method: "POST", body: { ...productionForm, menuItemId: Number(productionForm.menuItemId), portions: Number(productionForm.portions), area } });
    setToast("Producción registrada y stock descontado.");
    setProductionForm({ menuItemId: "", portions: 1 });
    reload(); reloadSummary(); reloadMovements(); reloadProduction();
  }

  async function registerWaste(event) {
    event.preventDefault();
    await api("/inventory/waste", { method: "POST", body: { ...wasteForm, productId: Number(wasteForm.productId), quantity: Number(wasteForm.quantity), area } });
    setToast("Merma registrada con costo y responsable.");
    setWasteForm({ productId: "", quantity: "", reason: "VENCIMIENTO", detail: "" });
    reload(); reloadSummary(); reloadMovements(); reloadProduction();
  }

  async function closeDay() {
    await api("/inventory/daily-close", { method: "POST", body: { area, counts: (products || []).map((product) => ({ productId: product.id, actual: Number(product.stock) })), notes: "Conteo físico confirmado desde el demo" } });
    setToast("Cierre diario registrado sin diferencias.");
    reloadProduction();
  }

  if (loading) return <LoadingSpinner />;

  return (
    <div className="space-y-5">
      <Toast message={toast} onClose={() => setToast("")} />
      <PageHeader
        eyebrow="Administracion"
        title={isKardex ? "Kardex de Inventario" : "Inventario"}
        description="Control de productos, stock minimo, movimientos y valorizacion por area."
        actions={!fixedArea ? <Tabs tabs={["RESTAURANTE", "BARTENDER"].map((item) => ({ value: item, label: item }))} value={area} onChange={setArea} /> : <span className="rounded-full bg-park-green-soft px-3 py-2 text-xs font-black text-park-green">Área: {fixedArea}</span>}
      />
      <Tabs tabs={[{ value: "STOCK", label: "Stock" }, { value: "PRODUCCION", label: "Producción y recetas" }, { value: "MERMA", label: "Mermas" }, { value: "CIERRE", label: "Cierre diario" }, { value: "KARDEX", label: "Kardex" }]} value={view} onChange={setView} />
      {view !== "STOCK" && view !== "KARDEX" ? <ProductionPanel view={view} data={production} products={products || []} productionForm={productionForm} setProductionForm={setProductionForm} wasteForm={wasteForm} setWasteForm={setWasteForm} onProduction={registerProduction} onWaste={registerWaste} onClose={closeDay} /> : null}
      {view === "STOCK" || view === "KARDEX" ? <>
      <section className="rounded-card border border-park-border bg-white p-5 shadow-card">
        <div className="mt-5 grid gap-3 md:grid-cols-4">
          <Metric icon={<Boxes />} label="Productos" value={summary.totalProducts} />
          <Metric icon={<SlidersHorizontal />} label="Stock bajo" value={summary.lowStock} />
          <Metric icon={<Minus />} label="Sin stock" value={summary.noStock} />
          <Metric icon={<ClipboardList />} label="Valor" value={`S/ ${Number(summary.value).toFixed(2)}`} />
        </div>
      </section>

      <section className="rounded-card border border-park-border bg-white p-5 shadow-card">
        <div className="grid gap-3 md:grid-cols-4">
          <UiInput label="Buscar" placeholder="Producto..." value={search} onChange={(event) => setSearch(event.target.value)} />
          <UiSelect label="Categoria" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}><option value="">Todas</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</UiSelect>
          <UiSelect label="Stock" value={stockStatus} onChange={(event) => setStockStatus(event.target.value)}><option value="">Todos</option><option value="OK">Stock OK</option><option value="STOCK_BAJO">Stock Bajo</option><option value="SIN_STOCK">Sin Stock</option></UiSelect>
          <UiSelect label="Movimiento" value={movementType} onChange={(event) => setMovementType(event.target.value)}><option value="">Todos</option><option value="ENTRADA">Entrada</option><option value="SALIDA">Salida</option><option value="AJUSTE">Ajuste</option><option value="ENTRADA_COMPRA">Entrada compra</option></UiSelect>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Action icon={<Plus size={16} />} label="+ Producto" onClick={() => setMode("PRODUCTO")} />
          <Action icon={<Plus size={16} />} label="Entrada" onClick={() => setMode("ENTRADA")} />
          <Action icon={<Minus size={16} />} label="Salida" onClick={() => setMode("SALIDA")} />
          <Action icon={<SlidersHorizontal size={16} />} label="Ajuste" onClick={() => setMode("AJUSTE")} />
        </div>
      </section>

      {mode === "PRODUCTO" && <ProductForm form={productForm} setForm={setProductForm} categories={categories} onSubmit={createProduct} onCancel={() => setMode("")} />}
      {["ENTRADA", "SALIDA", "AJUSTE"].includes(mode) && <MovementForm mode={mode} form={moveForm} setForm={setMoveForm} products={products} product={selectedProduct} onSubmit={movement} onCancel={() => setMode("")} />}

      {view === "KARDEX" ? (
        <Table columns={["Fecha", "Producto", "Area", "Tipo", "Cantidad", "Stock anterior", "Stock nuevo", "Motivo", "Usuario"]} rows={movements || []} renderRow={(move) => (
          <tr key={move.id}><td className="px-4 py-3">{new Date(move.createdAt).toLocaleString("es-PE")}</td><td className="px-4 py-3 font-bold">{move.product?.name}</td><td className="px-4 py-3">{move.product?.area}</td><td className="px-4 py-3"><StatusBadge value={move.type} /></td><td className="px-4 py-3">{Number(move.quantity)}</td><td className="px-4 py-3">{Number(move.beforeQty)}</td><td className="px-4 py-3">{Number(move.afterQty)}</td><td className="px-4 py-3">{move.reason}</td><td className="px-4 py-3">{move.createdById || "Sistema"}</td></tr>
        )} />
      ) : (
        <Table columns={["Producto", "Categoria", "Unidad", "Stock actual", "Stock minimo", "Costo", "Estado", "Acciones"]} rows={products || []} renderRow={(product) => (
          <tr key={product.id}><td className="px-4 py-3 font-bold">{product.name}</td><td className="px-4 py-3">{product.category?.name}</td><td className="px-4 py-3">{product.unit}</td><td className="px-4 py-3">{Number(product.stock)}</td><td className="px-4 py-3">{Number(product.minStock)}</td><td className="px-4 py-3">S/ {Number(product.cost).toFixed(2)}</td><td className="px-4 py-3"><StatusBadge value={product.stockStatus} /></td><td className="px-4 py-3"><button className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-black text-park-green" onClick={() => { setMoveForm({ ...moveForm, productId: product.id }); setMode("ENTRADA"); }}>Editar</button></td></tr>
        )} />
      )}
      </> : null}
    </div>
  );
}

function ProductionPanel({ view, data, products, productionForm, setProductionForm, wasteForm, setWasteForm, onProduction, onWaste, onClose }) {
  if (view === "PRODUCCION") return <><section className="grid gap-3 md:grid-cols-3"><Metric icon={<Factory />} label="Porciones producidas hoy" value={data.metrics?.producedPortions || 0}/><Metric icon={<Trash2 />} label="Costo de merma" value={`S/ ${Number(data.metrics?.wasteCost || 0).toFixed(2)}`}/><Metric icon={<Boxes />} label="Insumos con alerta" value={data.metrics?.lowStock || 0}/></section><section className="rounded-card border border-park-border bg-white p-5 shadow-card"><h3 className="font-black text-park-green">Registrar lote de producción</h3><p className="mt-1 text-sm text-park-muted">Selecciona una receta y las porciones. El sistema calcula y descuenta cada ingrediente en su unidad base.</p><form className="mt-4 grid gap-3 md:grid-cols-3" onSubmit={onProduction}><Select label="Receta" value={productionForm.menuItemId} onChange={(menuItemId) => setProductionForm({ ...productionForm, menuItemId })}><option value="">Seleccionar</option>{(data.recipes || []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</Select><Input label="Porciones" type="number" min="1" value={productionForm.portions} onChange={(portions) => setProductionForm({ ...productionForm, portions })}/><div className="flex items-end"><button className="h-11 rounded-lg bg-park-green px-5 text-sm font-black text-white">Producir y descontar</button></div></form><div className="mt-5 grid gap-3 lg:grid-cols-2">{(data.recipes || []).map((recipe) => <article key={recipe.id} className="rounded-xl border border-park-border p-4"><div className="flex items-center justify-between"><h4 className="font-black">{recipe.name}</h4><StatusBadge value={recipe.available ? "DISPONIBLE" : "SIN_STOCK"}/></div><p className="mt-2 text-xs text-park-muted">{(recipe.ingredients || []).map((item) => `${item.quantity} ${item.unit} ${item.name}`).join(" · ")}</p><p className="mt-2 text-xs font-black text-park-green">Rendimiento registrado por porción</p></article>)}</div></section></>;
  if (view === "MERMA") return <section className="rounded-card border border-park-border bg-white p-5 shadow-card"><h3 className="font-black text-park-green">Registrar merma o pérdida</h3><p className="mt-1 text-sm text-park-muted">Toda salida queda vinculada a un motivo, costo, fecha y responsable.</p><form className="mt-4 grid gap-3 md:grid-cols-4" onSubmit={onWaste}><Select label="Insumo" value={wasteForm.productId} onChange={(productId) => setWasteForm({ ...wasteForm, productId })}><option value="">Seleccionar</option>{products.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.stock} {item.unit}</option>)}</Select><Input label="Cantidad" type="number" min=".01" step=".01" value={wasteForm.quantity} onChange={(quantity) => setWasteForm({ ...wasteForm, quantity })}/><Select label="Motivo" value={wasteForm.reason} onChange={(reason) => setWasteForm({ ...wasteForm, reason })}><option value="VENCIMIENTO">Vencimiento</option><option value="DERRAME">Derrame</option><option value="ERROR_PREPARACION">Error de preparación</option><option value="CORTESIA">Cortesía autorizada</option></Select><Input label="Detalle opcional" value={wasteForm.detail} onChange={(detail) => setWasteForm({ ...wasteForm, detail })}/><button className="rounded-lg bg-red-700 px-5 py-3 text-sm font-black text-white md:col-span-4">Registrar merma</button></form><div className="mt-5 space-y-2">{(data.waste || []).map((item) => <div key={item.id} className="flex flex-wrap justify-between gap-3 rounded-xl bg-slate-50 p-3 text-sm"><b>{item.productName}</b><span>{item.quantity} {item.unit}</span><span>{item.reason}</span><strong>S/ {Number(item.cost).toFixed(2)}</strong></div>)}</div></section>;
  return <section className="rounded-card border border-park-border bg-white p-5 shadow-card"><h3 className="font-black text-park-green">Cierre diario de {data.area}</h3>{data.closing ? <div className="mt-4 flex items-center gap-3 rounded-xl bg-park-green-soft p-4 text-park-green"><CheckCircle2/><div><b>Cierre completado</b><p className="text-sm">Variación valorizada: S/ {Number(data.closing.varianceCost || 0).toFixed(2)}</p></div></div> : <><p className="mt-2 text-sm text-park-muted">Para el demo se cargan las existencias actuales como conteo físico. En operación, cada responsable ingresará la cantidad real.</p><div className="mt-4 grid gap-2 md:grid-cols-2">{products.map((item) => <div className="flex justify-between rounded-xl border border-park-border p-3 text-sm" key={item.id}><b>{item.name}</b><span>{item.stock} {item.unit}</span></div>)}</div><button onClick={onClose} className="mt-4 rounded-lg bg-park-green px-5 py-3 text-sm font-black text-white">Confirmar conteo y cerrar día</button></>}</section>;
}

function ProductForm({ form, setForm, categories, onSubmit, onCancel }) {
  return <section className="rounded-card border border-park-border bg-white p-5 shadow-card"><h3 className="font-black">Nuevo producto</h3><form className="mt-4 grid gap-3 md:grid-cols-4" onSubmit={onSubmit}><Input label="Producto" value={form.name} onChange={(name) => setForm({ ...form, name })} /><Select label="Categoria" value={form.categoryId} onChange={(categoryId) => setForm({ ...form, categoryId })}><option value="">Seleccionar</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</Select><Input label="Unidad" value={form.unit} onChange={(unit) => setForm({ ...form, unit })} /><Input label="Stock" type="number" value={form.stock} onChange={(stock) => setForm({ ...form, stock })} /><Input label="Stock minimo" type="number" value={form.minStock} onChange={(minStock) => setForm({ ...form, minStock })} /><Input label="Costo" type="number" step="0.01" value={form.cost} onChange={(cost) => setForm({ ...form, cost })} /><Input label="Precio venta" type="number" step="0.01" value={form.price} onChange={(price) => setForm({ ...form, price })} /><div className="flex items-end gap-2"><button className="h-11 rounded-lg bg-park-green px-4 text-sm font-black text-white">Guardar</button><button type="button" className="h-11 rounded-lg border px-4 text-sm font-black" onClick={onCancel}>Cancelar</button></div></form></section>;
}

function MovementForm({ mode, form, setForm, products, product, onSubmit, onCancel }) {
  return <section className="rounded-card border border-park-border bg-white p-5 shadow-card"><h3 className="font-black">{mode === "ENTRADA" ? "Registrar entrada" : mode === "SALIDA" ? "Registrar salida" : "Realizar ajuste"}</h3><form className="mt-4 grid gap-3 md:grid-cols-5" onSubmit={onSubmit}><Select label="Producto" value={form.productId} onChange={(productId) => setForm({ ...form, productId })}><option value="">Seleccionar</option>{products.map((item) => <option key={item.id} value={item.id}>{item.name} - Stock {Number(item.stock)}</option>)}</Select><Input label={mode === "AJUSTE" ? "Nuevo stock" : "Cantidad"} type="number" min="0.01" step="0.01" value={form.quantity} onChange={(quantity) => setForm({ ...form, quantity })} /><Input label="Costo opcional" type="number" step="0.01" value={form.cost} onChange={(cost) => setForm({ ...form, cost })} /><Input label="Motivo" value={form.reason} onChange={(reason) => setForm({ ...form, reason })} /><Input label="Referencia" value={form.reference} onChange={(reference) => setForm({ ...form, reference })} /><div className="md:col-span-5 flex items-center justify-between gap-2"><p className="text-sm text-park-muted">{product ? `Stock actual: ${Number(product.stock)} ${product.unit}` : "Selecciona un producto"}</p><div className="flex gap-2"><button type="button" className="rounded-lg border px-4 py-2 text-sm font-black" onClick={onCancel}>Cancelar</button><button className="rounded-lg bg-park-green px-4 py-2 text-sm font-black text-white">Guardar movimiento</button></div></div></form></section>;
}

function Metric({ icon, label, value }) { return <div className="rounded-card border border-park-border bg-park-bg p-4"><div className="flex items-center gap-2 text-park-green">{icon}<span className="text-xl font-black">{value}</span></div><p className="mt-1 text-xs font-black uppercase text-park-muted">{label}</p></div>; }
function Action({ icon, label, onClick }) { return <button className="inline-flex items-center gap-2 rounded-button border border-park-border px-4 py-2 text-sm font-black text-park-green hover:bg-park-light" onClick={onClick}>{icon}{label}</button>; }
function Label({ text }) { return <label className="mb-1 block text-xs font-black uppercase text-park-muted">{text}</label>; }
function Input({ label, value, onChange, ...props }) { return <div><Label text={label} /><input className="h-11 w-full rounded-input border border-park-border px-3 text-sm outline-none focus:border-park-green focus:ring-2 focus:ring-park-green/15" value={value} onChange={(event) => onChange(event.target.value)} required={!String(label).toLowerCase().includes("opcional")} {...props} /></div>; }
function Select({ label, value, onChange, children }) { return <div><Label text={label} /><select className="h-11 w-full rounded-input border border-park-border px-3 text-sm outline-none focus:border-park-green focus:ring-2 focus:ring-park-green/15" value={value} onChange={(event) => onChange(event.target.value)} required>{children}</select></div>; }
