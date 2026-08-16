import cors from "cors";
import "dotenv/config";
import express from "express";
import helmet from "helmet";
import { createServer } from "node:http";
import jwt from "jsonwebtoken";
import morgan from "morgan";
import QRCode from "qrcode";
import { Server as SocketServer } from "socket.io";
import { initializeDatabase, mutateState, readState } from "./db.js";

const app = express();
const httpServer = createServer(app);
const io = new SocketServer(httpServer, { cors: { origin: true, credentials: true } });
const port = Number(process.env.PORT || 3000);
const jwtSecret = process.env.JWT_SECRET || "park-plaza-local-demo";
app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "3mb" }));
app.use(morgan("dev"));
app.use((req, res, next) => {
  res.on("finish", () => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && res.statusCode < 400) {
      io.emit("state:changed", { path: req.path, method: req.method, clientId: req.client?.id || null, at: Date.now() });
    }
  });
  next();
});

io.on("connection", (socket) => {
  socket.emit("realtime:ready", { connected: true, at: Date.now() });
});

const nextId = (state, key) => ++state.counters[key];
const now = () => new Date().toISOString();
const code = (prefix, id) => `${prefix}-${String(id).padStart(4, "0")}`;
const publicToken = (clientId) => jwt.sign({ sub: clientId, kind: "CLIENT" }, jwtSecret, { expiresIn: "30d" });

app.get("/api/health", async (_req, res, next) => {
  try { await readState(); res.json({ status: "ok", database: "connected", persistence: "postgresql", mode: "demo" }); } catch (error) { next(error); }
});

app.post("/api/public/identify", async (req, res, next) => {
  try {
    const documentNumber = normalizeDocument(req.body.documentNumber);
    if (!documentNumber) return res.status(400).json({ message: "Ingresa un documento" });
    const client = await mutateState((state) => {
      const existing = state.clients.find((row) => normalizeDocument(row.documentNumber) === documentNumber);
      if (existing) throw httpError(409, "Este documento ya tiene una cuenta. Usa ‘Recuperar mi reserva’ con el celular registrado; no se mezclaron los datos ingresados.");
      const id = nextId(state, "client");
      const item = { id, documentType: req.body.documentType || "DNI", documentNumber, firstName: req.body.firstName || "Visitante", lastName: req.body.lastName || "Park Plaza", phone: req.body.phone || "", email: req.body.email || "", status: "ACTIVO", createdAt: now() };
      state.clients.push(item);
      audit(state, "CLIENTE", "IDENTIFICAR", `Cliente ${documentNumber}`, null);
      return item;
    });
    res.json({ client, token: publicToken(client.id) });
  } catch (error) { next(error); }
});

app.post("/api/public/recover", async (req, res, next) => {
  try {
    const documentNumber = normalizeDocument(req.body.documentNumber);
    const phone = String(req.body.phone || "").replace(/\D/g, "");
    if (!documentNumber || phone.length < 6) return res.status(400).json({ message: "Ingresa tu documento y celular" });
    const state = await readState();
    const client = state.clients.find((item) => normalizeDocument(item.documentNumber) === documentNumber && String(item.phone || "").replace(/\D/g, "") === phone);
    if (!client) return res.status(404).json({ message: "No encontramos una experiencia con esos datos. Recepción puede ayudarte." });
    if (["BLOQUEADO", "INACTIVO"].includes(client.status)) return res.status(403).json({ message: "Esta cuenta está deshabilitada. Acércate a Recepción para reactivarla." });
    res.json({ client, token: publicToken(client.id) });
  } catch (error) { next(error); }
});

app.get("/api/public/catalog", async (_req, res, next) => {
  try {
    const state = await readState();
    const roomGroups = Object.values(state.rooms.reduce((acc, room) => {
      const key = room.type.name;
      acc[key] ||= { ...room.type, capacity: room.capacity, price: room.price, features: room.features, available: 0 };
      if (room.status === "LIBRE") acc[key].available++;
      return acc;
    }, {}));
    res.json({ services: state.services, roomTypes: roomGroups, menu: state.menuItems.filter((item) => item.active).map((item) => hydrateMenuItem(state, item)), eventSpaces: eventSpaces(), ...experienceCatalog(state), parking: { available: state.cochera.filter((item) => item.status === "LIBRE").length, motorcyclePrice: 0, carPrice: 15, truckPrice: 20 } });
  } catch (error) { next(error); }
});

app.get("/api/public/availability/:serviceCode", async (req, res, next) => {
  try {
    const state = await readState();
    const service = state.services.find((item) => item.code === req.params.serviceCode);
    if (!service) throw httpError(404, "Experiencia no encontrada");
    const start = new Date(`${req.query.from || state.settings.today}T12:00:00`);
    const days = Array.from({ length: 21 }, (_, index) => {
      const date = new Date(start.getTime() + index * 86400000).toISOString().slice(0, 10);
      const nextDate = new Date(new Date(`${date}T12:00:00`).getTime() + 86400000).toISOString().slice(0, 10);
      const slotNames = service.code === "PISCINA" ? ["09:00", "13:00", "16:00"] : service.code === "MIRADOR" ? ["16:30", "18:00", "19:30"] : ["15:00"];
      const slots = slotNames.map((slot) => { const used = state.bookings.filter((item) => item.serviceCode === service.code && item.date === date && item.slot === slot && !["CANCELADA", "FINALIZADA"].includes(item.status)).reduce((sum, item) => sum + Number(item.people || 1), 0); const capacity = Number(service.capacity || state.rooms.length); return { time: slot, capacity, remaining: Math.max(0, capacity - used), available: used < capacity }; });
      const roomRemaining = state.rooms.filter((room) => room.status === "LIBRE" && !state.bookings.some((item) => item.roomId === room.id && !["CANCELADA", "FINALIZADA"].includes(item.status) && overlaps(date, nextDate, item.checkIn, item.checkOut))).length;
      return { date, available: service.code === "HOSPEDAJE" ? roomRemaining > 0 : slots.some((item) => item.available), remaining: service.code === "HOSPEDAJE" ? roomRemaining : slots.reduce((sum, item) => sum + item.remaining, 0), slots };
    });
    res.json(days);
  } catch (error) { next(error); }
});

app.get("/api/public/rooms", async (req, res, next) => {
  try {
    const state = await readState();
    const bookedIds = state.bookings.filter((booking) => !["CANCELADA", "FINALIZADA"].includes(booking.status) && overlaps(req.query.checkIn, req.query.checkOut, booking.checkIn, booking.checkOut)).map((booking) => booking.roomId);
    res.json(state.rooms.filter((room) => room.status === "LIBRE" && !bookedIds.includes(room.id) && (!req.query.type || room.type.name === req.query.type)));
  } catch (error) { next(error); }
});

app.post("/api/public/bookings", clientAuth, async (req, res, next) => {
  try {
    const result = await mutateState((state) => {
      const serviceCode = req.body.serviceCode || "HOSPEDAJE";
      const service = state.services.find((item) => item.code === serviceCode);
      if (!service) throw httpError(400, "Servicio no válido");
      if (serviceCode === "HOSPEDAJE" && dayDiff(req.body.checkIn, req.body.checkOut) <= 0) throw httpError(400, "La fecha de salida debe ser posterior a la fecha de entrada");
      const room = serviceCode === "HOSPEDAJE" ? state.rooms.find((item) => item.id === Number(req.body.roomId) && item.status === "LIBRE") : null;
      if (serviceCode === "HOSPEDAJE" && !room) throw httpError(409, "La habitación ya no está disponible");
      const bookingId = nextId(state, "booking");
      const people = Math.max(1, Number(req.body.people || 1));
      if (serviceCode !== "HOSPEDAJE") { const used = state.bookings.filter((item) => item.serviceCode === serviceCode && item.date === req.body.date && item.slot === req.body.slot && !["CANCELADA", "FINALIZADA"].includes(item.status)).reduce((sum, item) => sum + Number(item.people || 1), 0); if (used + people > Number(service.capacity || 999)) throw httpError(409, "Ya no hay cupos suficientes en ese horario"); }
      const nights = serviceCode === "HOSPEDAJE" ? Math.max(1, dayDiff(req.body.checkIn, req.body.checkOut)) : 1;
      const extrasTotal = Number(req.body.extrasTotal || 0);
      const parkingTotal = Number(req.body.parkingTotal || 0);
      const total = Number(req.body.total || (room ? room.price * nights : service.price * people) + extrasTotal + parkingTotal);
      // Cualquier experiencia se puede reservar con adelanto. Su acceso
      // permanece pendiente hasta que el cliente complete el saldo.
      const ratio = req.body.paymentMethod === "CAJA HOTEL" ? 0 : req.body.payMode === "HALF" ? 0.5 : 1;
      const paid = round(total * ratio);
      const booking = { id: bookingId, code: code("RES", bookingId), clientId: req.client.id, serviceCode, planCode: req.body.planCode || "STANDARD", planName: req.body.planName || service.name, roomId: room?.id || null, room, checkIn: req.body.checkIn || state.settings.today, checkOut: req.body.checkOut || req.body.date || state.settings.today, date: req.body.date || req.body.checkIn || state.settings.today, slot: req.body.slot || "10:00", people, adults: Number(req.body.adults || people), children: Number(req.body.children || 0), guests: req.body.guests || [], extras: req.body.extras || [], preorderItems: req.body.preorderItems || [], preferences: req.body.preferences || {}, parking: req.body.parking || null, total, paid, balance: round(total - paid), paymentStatus: ratio === 1 ? "PAGADO" : ratio > 0 ? "PARCIAL" : "PENDIENTE_CAJA", status: ratio === 1 ? "CONFIRMADA" : "PENDIENTE_PAGO", createdAt: now() };
      if (booking.parking && booking.parking.type !== "MOTO") { const space = state.cochera.find((item) => item.status === "LIBRE"); if (!space) throw httpError(409, "No quedan espacios de cochera"); space.status = "RESERVADO"; space.entries = [{ id: Date.now(), clientId: req.client.id, bookingId, plate: booking.parking.plate, vehicleType: booking.parking.type, status: "RESERVADO", startsAt: booking.date }]; booking.parkingSpace = space.code; }
      state.bookings.push(booking);
      if (paid > 0) { const paymentId = nextId(state, "payment"); state.payments.push({ id: paymentId, bookingId, clientId: req.client.id, amount: paid, method: req.body.paymentMethod || "YAPE", status: "APROBADO", createdAt: now() }); }
      let pass = state.passes.find((item) => item.clientId === req.client.id && item.status !== "REVOCADO");
      if (!pass) { const passId = nextId(state, "pass"); pass = { id: passId, clientId: req.client.id, code: `PP-${randomCode()}`, status: "ACTIVO", createdAt: now() }; state.passes.push(pass); }
      const entitlementId = nextId(state, "entitlement");
      const active = ratio === 1;
      state.entitlements.push({ id: entitlementId, passId: pass.id, bookingId, serviceCode, status: active ? "ACTIVO" : "PENDIENTE", people, date: booking.date, slot: booking.slot, usedAt: null, createdAt: now() });
      if (serviceCode === "HOSPEDAJE") state.reservations.push({ ...booking, client: req.client, room, advance: paid, totalPrice: total });
      if (active && booking.preorderItems.length) booking.orderIds = createScheduledOrders(state, booking, req.client.id);
      audit(state, "RESERVAS", "CREAR", `${booking.code} ${serviceCode} S/ ${total}`, null);
      return { booking, pass: hydratePass(state, pass) };
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});

app.post("/api/public/bookings/:id/pay-balance", clientAuth, async (req, res, next) => {
  try {
    const result = await mutateState((state) => {
      const booking = state.bookings.find((item) => item.id === Number(req.params.id) && item.clientId === req.client.id);
      if (!booking) throw httpError(404, "Reserva no encontrada");
      if (booking.balance <= 0) throw httpError(409, "La reserva ya está pagada");
      const paymentId = nextId(state, "payment");
      state.payments.push({ id: paymentId, bookingId: booking.id, clientId: req.client.id, amount: booking.balance, method: req.body.paymentMethod || "YAPE", status: "APROBADO", createdAt: now() });
      booking.paid = booking.total; booking.balance = 0; booking.paymentStatus = "PAGADO"; booking.status = "CONFIRMADA";
      if (booking.preorderItems?.length && !booking.orderIds?.length) booking.orderIds = createScheduledOrders(state, booking, req.client.id);
      state.entitlements.filter((item) => item.bookingId === booking.id).forEach((item) => { item.status = "ACTIVO"; });
      const pass = state.passes.find((item) => item.clientId === req.client.id && item.status !== "REVOCADO");
      audit(state, "PAGOS", "COMPLETAR", `${booking.code} pagada`, null);
      return { booking, pass: hydratePass(state, pass) };
    });
    res.json(result);
  } catch (error) { next(error); }
});

app.get("/api/public/my-experience", clientAuth, async (req, res, next) => {
  try {
    const state = await readState();
    const pass = state.passes.find((item) => item.clientId === req.client.id && item.status !== "REVOCADO");
    res.json({ client: req.client, pass: pass ? hydratePass(state, pass) : null, bookings: state.bookings.filter((item) => item.clientId === req.client.id), events: state.events.filter((item) => item.clientId === req.client.id), orders: state.orders.filter((item) => item.clientId === req.client.id), requests: state.requests.filter((item) => item.clientId === req.client.id) });
  } catch (error) { next(error); }
});

app.post("/api/public/event-quotes", clientAuth, async (req, res, next) => {
  try {
    const result = await mutateState((state) => createEvent(state, {
      ...req.body,
      clientId: req.client.id,
      name: req.body.name || "Evento Park Plaza",
      price: Number(req.body.estimatedTotal || 0),
      advance: 0,
      status: "COTIZACION"
    }, null));
    res.status(201).json(result);
  } catch (error) { next(error); }
});

app.get("/api/public/pass/:code/qr", async (req, res, next) => {
  try {
    const state = await readState();
    const pass = state.passes.find((item) => item.code === req.params.code);
    if (!pass) return res.status(404).json({ message: "Pase no encontrado" });
    const payload = jwt.sign({ pass: pass.code, kind: "PARK_PLAZA_PASS" }, jwtSecret);
    const png = await QRCode.toBuffer(payload, { width: 420, margin: 2, color: { dark: "#0f3d2e", light: "#ffffff" } });
    res.type("png").send(png);
  } catch (error) { next(error); }
});

app.post("/api/public/orders", clientAuth, async (req, res, next) => {
  try {
    const order = await mutateState((state) => {
      const paidExperience = [...state.bookings].reverse().find((item) => item.clientId === req.client.id && ["HOSPEDAJE", "PISCINA", "MIRADOR"].includes(item.serviceCode) && item.paymentStatus === "PAGADO" && !["CANCELADA", "FINALIZADA"].includes(item.status));
      const paidEvent = [...state.events].reverse().find((item) => item.clientId === req.client.id && item.status === "CONFIRMADO" && Number(item.balance || 0) <= 0);
      if (!paidExperience && !paidEvent) throw httpError(403, "Necesitas una experiencia pagada y vigente para realizar pedidos desde la app");
      const items = (req.body.items || []).map((entry) => {
        const menuItem = state.menuItems.find((item) => item.id === Number(entry.menuItemId) && item.active);
        if (!menuItem) throw httpError(400, "Producto no disponible");
        return { menuItemId: menuItem.id, name: menuItem.name, quantity: Math.max(1, Number(entry.quantity || 1)), price: menuItem.price, recipe: menuItem.recipe || [], area: menuItem.area, notes: entry.notes || "" };
      });
      if (!items.length) throw httpError(400, "Agrega productos al pedido");
      reserveIngredients(state, items);
      const groupCode = `GRP-${Date.now().toString().slice(-8)}`;
      const orders = ["RESTAURANTE", "BARTENDER"].map((area) => {
        const areaItems = items.filter((item) => item.area === area);
        if (!areaItems.length) return null;
        const id = nextId(state, "order");
        const result = { id, code: code("PED", id), groupCode, bookingId: paidExperience?.id || null, eventId: paidEvent?.id || null, experienceCode: paidExperience?.serviceCode || "EVENTOS", clientId: req.client.id, area, roomId: Number(req.body.roomId || paidExperience?.roomId) || null, items: areaItems, total: round(areaItems.reduce((sum, item) => sum + item.price * item.quantity, 0)), status: "PENDIENTE", estimatedMinutes: Math.max(...areaItems.map((item) => state.menuItems.find((menu) => menu.id === item.menuItemId)?.prepMinutes || 0)), notes: req.body.notes || "", createdAt: now(), updatedAt: now() };
        state.orders.push(result); audit(state, "PEDIDOS", "CREAR", `${result.code} (${groupCode})`, null); return result;
      }).filter(Boolean);
      const total = round(orders.reduce((sum, item) => sum + item.total, 0));
      return { ...orders[0], groupCode, orders, total };
    });
    res.status(201).json(order);
  } catch (error) { next(error); }
});

app.post("/api/public/requests", clientAuth, async (req, res, next) => {
  try {
    const request = await mutateState((state) => {
      const type = req.body.type || "CONSERJERIA";
      const requiresMaintenance = type === "MANTENIMIENTO";
      const cleaningRequest = ["LIMPIEZA", "TOALLAS"].includes(type);
      const booking = [...state.bookings].reverse().find((item) => item.clientId === req.client.id && item.serviceCode === "HOSPEDAJE" && item.roomId && !["CANCELADA", "FINALIZADA"].includes(item.status));
      const room = booking ? state.rooms.find((item) => item.id === Number(booking.roomId)) : null;
      const id = nextId(state, "request");
      const item = { id, code: code("SOL", id), clientId: req.client.id, type, area: cleaningRequest ? "LIMPIEZA" : "RECEPCION", location: req.body.location || (room ? `Habitación ${room.number}` : "Reportado por huésped"), description: req.body.description || "", priority: req.body.priority || "MEDIA", status: requiresMaintenance ? "ABIERTO" : "PENDIENTE", requiresMaintenance, evidences: [], createdAt: now() };
      state.requests.unshift(item);
      if (cleaningRequest && room) {
        const taskId = nextId(state, "task");
        const task = { id: taskId, code: code("LIM", taskId), requestId: item.id, clientId: req.client.id, roomId: room.id, room, serviceType: type, description: item.description, assignedEmployeeId: null, assignedTo: null, priority: item.priority, status: "PENDIENTE", evidences: [], operationalReports: [], createdAt: now() };
        state.tasks.push(task);
        item.taskId = task.id;
      }
      audit(state, "SERVICIO_CLIENTE", "SOLICITAR", `${item.code} ${type}`, null);
      return item;
    });
    res.status(201).json(request);
  } catch (error) { next(error); }
});

app.post("/api/auth/login", async (req, res, next) => {
  try {
    const state = await readState();
    const user = state.users.find((item) => item.email.toLowerCase() === String(req.body.email || "").toLowerCase());
    if (!user || user.status !== "ACTIVO" || req.body.password !== "ParkPlaza123*") return res.status(401).json({ message: "Credenciales incorrectas o cuenta deshabilitada" });
    res.json({ token: jwt.sign({ sub: user.id, kind: "STAFF" }, jwtSecret, { expiresIn: "12h" }), user });
  } catch (error) { next(error); }
});

app.use("/api", staffAuth);
app.get("/api/auth/me", (req, res) => res.json({ user: req.user }));

app.get("/api/service-bookings", async (req, res, next) => {
  try { const state = await readState(); const rows = state.bookings.filter((item) => !req.query.serviceCode || item.serviceCode === req.query.serviceCode).map((item) => ({ ...item, client: state.clients.find((client) => client.id === item.clientId), payments: state.payments.filter((payment) => payment.bookingId === item.id), entitlement: state.entitlements.find((entry) => entry.bookingId === item.id) })); res.json(rows); } catch (error) { next(error); }
});
app.post("/api/service-bookings/:id/pay", async (req, res, next) => {
  try { const result = await mutateState((state) => { const booking = state.bookings.find((item) => item.id === Number(req.params.id)); if (!booking) throw httpError(404, "Reserva de servicio no encontrada"); const amount = Number(req.body.amount || booking.balance); if (amount <= 0 || amount > booking.balance) throw httpError(409, "Monto no válido para el saldo"); return registerPayment(state, { bookingId: booking.id, clientId: booking.clientId, amount, method: req.body.method || "EFECTIVO", concept: `Pago en caja ${booking.code}`, area: "RECEPCION" }, req.user.id); }); res.status(201).json(result); } catch (error) { next(error); }
});

app.post("/api/access/validate", async (req, res, next) => {
  try {
    const result = await mutateState((state) => {
      const raw = String(req.body.code || "");
      let passCode = raw;
      try { passCode = jwt.verify(raw, jwtSecret).pass || raw; } catch {}
      const pass = state.passes.find((item) => item.code === passCode);
      if (!pass) throw httpError(404, "QR no reconocido");
      const client = state.clients.find((item) => item.id === pass.clientId);
      if (!client || ["BLOQUEADO", "INACTIVO"].includes(client.status) || pass.status === "REVOCADO") throw httpError(403, "El pase fue deshabilitado por Recepcion");
      const entitlement = state.entitlements.find((item) => item.passId === pass.id && item.serviceCode === req.body.serviceCode && ["ACTIVO", "UTILIZADO"].includes(item.status));
      if (!entitlement) throw httpError(403, "Este QR no tiene el servicio activo");
      if (entitlement.usedAt || entitlement.status === "UTILIZADO") throw httpError(409, `Acceso ya utilizado el ${new Date(entitlement.usedAt).toLocaleString("es-PE")}`);
      if (Number(req.body.people || entitlement.people) > entitlement.people) throw httpError(409, `Acceso válido solo para ${entitlement.people} personas`);
      entitlement.usedAt = now(); entitlement.status = "UTILIZADO";
      const id = nextId(state, "access");
      const log = { id, passId: pass.id, entitlementId: entitlement.id, serviceCode: entitlement.serviceCode, people: entitlement.people, employeeId: req.user.id, validatedAt: entitlement.usedAt };
      state.accessLogs.push(log); audit(state, "ACCESOS", "VALIDAR", `${pass.code} ${entitlement.serviceCode} ${entitlement.people} personas`, req.user.id);
      return { valid: true, client: { firstName: client.firstName, lastName: client.lastName, documentNumber: client.documentNumber }, entitlement, log };
    });
    res.json(result);
  } catch (error) { next(error); }
});

app.get("/api/access/logs", async (_req, res, next) => { try { const state = await readState(); res.json(state.accessLogs); } catch (error) { next(error); } });

app.patch("/api/orders/:id/status", async (req, res, next) => {
  try {
    const order = await mutateState((state) => {
      const item = state.orders.find((row) => row.id === Number(req.params.id));
      if (!item) throw httpError(404, "Pedido no encontrado");
      const target = req.body.status;
      if (target === "CANCELADO" && !["ENTREGADO", "CANCELADO"].includes(item.status)) releaseIngredients(state, item.items);
      if (target === "ENTREGADO" && item.status !== "ENTREGADO") consumeIngredients(state, item.items);
      item.status = target; item.estimatedMinutes = Number(req.body.estimatedMinutes || item.estimatedMinutes); item.updatedAt = now();
      audit(state, "PEDIDOS", "ESTADO", `${item.code}: ${target}`, req.user.id); return item;
    });
    res.json(order);
  } catch (error) { next(error); }
});
app.patch("/api/restaurante/:id/status", updateOrderStatus);
app.patch("/api/bartender/:id/status", updateOrderStatus);

app.get("/api/employees", async (_req, res, next) => { try { const state = await readState(); const today = now().slice(0, 10); res.json(state.employees.map((employee) => { const shift = state.shifts.find((item) => item.employeeId === employee.id && item.date === today); return { ...employee, currentAssignment: shift?.area || employee.currentAssignment || null, currentShift: shift || null }; })); } catch (error) { next(error); } });
app.get("/api/shifts", async (req, res, next) => { try { const state = await readState(); res.json(state.shifts.filter((item) => !req.query.date || item.date === req.query.date)); } catch (error) { next(error); } });
app.post("/api/shifts", async (req, res, next) => {
  try { const shift = await mutateState((state) => { const overlap = state.shifts.some((item) => item.employeeId === Number(req.body.employeeId) && item.date === req.body.date && req.body.start < item.end && req.body.end > item.start); if (overlap) throw httpError(409, "El empleado ya tiene un turno superpuesto"); const id = nextId(state, "shift"); const item = { id, employeeId: Number(req.body.employeeId), date: req.body.date, start: req.body.start, end: req.body.end, area: req.body.area, status: "PROGRAMADO", replacementId: null }; state.shifts.push(item); audit(state, "TURNOS", "CREAR", `${item.date} ${item.area}`, req.user.id); return item; }); res.status(201).json(shift); } catch (error) { next(error); }
});
app.post("/api/attendance/check-in", async (req, res, next) => { try { const item = await attendanceAction(req, "INGRESO"); res.json(item); } catch (error) { next(error); } });
app.post("/api/attendance/check-out", async (req, res, next) => { try { const item = await attendanceAction(req, "SALIDA"); res.json(item); } catch (error) { next(error); } });
app.get("/api/payroll/weekly", async (req, res, next) => {
  try { const state = await readState(); const from = req.query.from || state.settings.today; const start = new Date(`${from}T00:00:00`); const end = new Date(start.getTime() + 7 * 86400000); res.json(state.employees.map((employee) => { const records = state.attendance.filter((item) => item.employeeId === employee.id && new Date(item.date) >= start && new Date(item.date) < end); const payableDays = new Set(records.filter((item) => item.checkIn && item.checkOut).map((item) => item.date)).size; const scheduled = state.shifts.filter((item) => item.employeeId === employee.id && new Date(`${item.date}T00:00:00`) >= start && new Date(`${item.date}T00:00:00`) < end).length; return { employeeId: employee.id, employee: `${employee.firstName} ${employee.lastName}`, dailyRate: employee.dailyRate, scheduledDays: scheduled, attendedDays: payableDays, absences: Math.max(0, scheduled - payableDays), payableDays, total: payableDays * employee.dailyRate }; })); } catch (error) { next(error); }
});

app.get("/api/clients", async (_req, res, next) => { try { const state = await readState(); res.json(state.clients.map((item) => hydrateClient(state, item))); } catch (error) { next(error); } });
app.post("/api/clients", async (req, res, next) => {
  try {
    const result = await mutateState((state) => {
      const documentNumber = normalizeDocument(req.body.documentNumber);
      if (!documentNumber) throw httpError(400, "Ingresa un documento");
      if (state.clients.some((item) => normalizeDocument(item.documentNumber) === documentNumber)) throw httpError(409, "Ya existe un cliente con este documento");
      const item = { id: nextId(state, "client"), ...compact(req.body), documentNumber, status: "ACTIVO", createdAt: now() };
      state.clients.push(item);
      audit(state, "CLIENTES", "CREAR", `Cliente ${documentNumber}`, req.user.id);
      return hydrateClient(state, item);
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});
app.patch("/api/clients/:id/status", async (req, res, next) => {
  try { const result = await mutateState((state) => { const client = state.clients.find((item) => item.id === Number(req.params.id)); if (!client) throw httpError(404, "Huesped no encontrado"); const target = req.body.status; if (!["ACTIVO", "BLOQUEADO", "INACTIVO"].includes(target)) throw httpError(400, "Estado no valido"); client.status = target; client.statusReason = req.body.reason || ""; client.updatedAt = now(); if (target !== "ACTIVO") { state.passes.filter((pass) => pass.clientId === client.id).forEach((pass) => { pass.status = "REVOCADO"; pass.revokedAt = now(); }); state.entitlements.filter((entitlement) => state.passes.some((pass) => pass.id === entitlement.passId && pass.clientId === client.id) && entitlement.status === "ACTIVO").forEach((entitlement) => { entitlement.status = "REVOCADO"; entitlement.revokedAt = now(); }); } audit(state, "CLIENTES", target === "ACTIVO" ? "REACTIVAR" : "DESHABILITAR", `${client.documentNumber}: ${req.body.reason || target}`, req.user.id); return hydrateClient(state, client); }); res.json(result); } catch (error) { next(error); }
});
app.post("/api/clients/:id/end-services", async (req, res, next) => {
  try { const result = await mutateState((state) => { const client = state.clients.find((item) => item.id === Number(req.params.id)); if (!client) throw httpError(404, "Huesped no encontrado"); const passIds = state.passes.filter((pass) => pass.clientId === client.id).map((pass) => pass.id); state.entitlements.filter((item) => passIds.includes(item.passId) && ["ACTIVO", "PENDIENTE"].includes(item.status)).forEach((item) => { item.status = "FINALIZADO"; item.finishedAt = now(); }); state.bookings.filter((item) => item.clientId === client.id && !["CANCELADA", "FINALIZADA"].includes(item.status)).forEach((item) => { if (item.serviceCode !== "HOSPEDAJE" || !state.stays.some((stay) => stay.reservationId === item.id && stay.status === "ACTIVA")) item.status = "FINALIZADA"; }); audit(state, "ACCESOS", "FINALIZAR_SERVICIOS", `${client.documentNumber}: ${req.body.reason || "Fin de vigencia"}`, req.user.id); return hydrateClient(state, client); }); res.json(result); } catch (error) { next(error); }
});

app.delete("/api/clients/:id", async (req, res, next) => {
  try {
    if (!["ADMINISTRADOR", "RECEPCION"].includes(req.user.role)) throw httpError(403, "Solo Recepcion o Administracion puede eliminar datos de prueba");
    const result = await mutateState((state) => {
      const clientId = Number(req.params.id);
      const client = state.clients.find((item) => item.id === clientId);
      if (!client) throw httpError(404, "Cliente no encontrado");
      if (normalizeDocument(req.body.confirmDocument) !== normalizeDocument(client.documentNumber)) throw httpError(400, "Escribe el documento del cliente para confirmar la eliminacion");

      const bookingIds = state.bookings.filter((item) => item.clientId === clientId).map((item) => item.id);
      const passIds = state.passes.filter((item) => item.clientId === clientId).map((item) => item.id);
      const stayIds = state.stays.filter((item) => item.clientId === clientId).map((item) => item.id);
      const requestIds = state.requests.filter((item) => item.clientId === clientId).map((item) => item.id);
      const activeRoomIds = state.stays.filter((item) => item.clientId === clientId && item.status === "ACTIVA").map((item) => item.roomId);
      state.rooms.filter((room) => activeRoomIds.includes(room.id)).forEach((room) => { room.status = "LIBRE"; });

      state.cochera.forEach((space) => {
        const remaining = (space.entries || []).filter((entry) => entry.clientId !== clientId && !bookingIds.includes(entry.bookingId));
        if (remaining.length !== (space.entries || []).length) { space.entries = remaining; space.status = remaining.length ? space.status : "LIBRE"; }
      });

      const removeClientRows = (key, predicate = (item) => item.clientId === clientId) => { const before = state[key].length; state[key] = state[key].filter((item) => !predicate(item)); return before - state[key].length; };
      const removed = {
        reservations: removeClientRows("reservations"),
        bookings: removeClientRows("bookings"),
        payments: removeClientRows("payments", (item) => item.clientId === clientId || bookingIds.includes(item.bookingId) || bookingIds.includes(item.reservationId) || stayIds.includes(item.stayId)),
        passes: removeClientRows("passes"),
        entitlements: removeClientRows("entitlements", (item) => passIds.includes(item.passId) || bookingIds.includes(item.bookingId)),
        accessLogs: removeClientRows("accessLogs", (item) => item.clientId === clientId || passIds.includes(item.passId)),
        orders: removeClientRows("orders"),
        requests: removeClientRows("requests"),
        tasks: removeClientRows("tasks", (item) => item.clientId === clientId || requestIds.includes(item.requestId)),
        stays: removeClientRows("stays"),
        events: removeClientRows("events"),
        invoices: removeClientRows("facturacion", (item) => item.clientId === clientId || bookingIds.includes(item.bookingId) || bookingIds.includes(item.reservationId)),
        poolEntries: removeClientRows("poolEntries")
      };
      audit(state, "CLIENTES", "ELIMINAR_DEMO", `Documento ${client.documentNumber}; dependencias ${Object.values(removed).reduce((sum, value) => sum + value, 0)}`, req.user.id);
      state.clients = state.clients.filter((item) => item.id !== clientId);
      return { deleted: true, client: { id: client.id, documentNumber: client.documentNumber, name: `${client.firstName} ${client.lastName}` }, removed };
    });
    res.json(result);
  } catch (error) { next(error); }
});

app.get("/api/reservations", async (_req, res, next) => {
  try { const state = await readState(); res.json(state.reservations.map((item) => hydrateReservation(state, item))); } catch (error) { next(error); }
});
app.post("/api/reservations", async (req, res, next) => {
  try {
    const result = await mutateState((state) => {
      const client = state.clients.find((item) => item.id === Number(req.body.clientId));
      const room = state.rooms.find((item) => item.id === Number(req.body.roomId));
      if (dayDiff(req.body.checkInDate, req.body.checkOutDate) <= 0) throw httpError(400, "La fecha de salida debe ser posterior a la fecha de entrada");
      if (!client || !room) throw httpError(400, "Cliente o habitacion no valida");
      if (state.reservations.some((item) => !["CANCELADA", "COMPLETADA"].includes(item.status) && item.roomId === room.id && overlaps(req.body.checkInDate, req.body.checkOutDate, item.checkInDate, item.checkOutDate))) throw httpError(409, "La habitacion ya esta reservada en esas fechas");
      const id = nextId(state, "booking");
      const total = Number(req.body.totalPrice || 0); const advance = Number(req.body.advance || 0);
      const reservation = { id, code: code("RES", id), ...req.body, clientId: client.id, roomId: room.id, totalPrice: total, advance, balance: round(total - advance), paymentStatus: advance >= total ? "PAGADO" : advance > 0 ? "PARCIAL" : "PENDIENTE", status: req.body.status || "CONFIRMADA", createdAt: now() };
      state.reservations.push(reservation);
      state.bookings.push({ id, code: reservation.code, clientId: client.id, serviceCode: "HOSPEDAJE", roomId: room.id, room, checkIn: reservation.checkInDate, checkOut: reservation.checkOutDate, date: reservation.checkInDate, slot: String(reservation.checkInDate).slice(11, 16) || "15:00", people: Number(reservation.adults || 1) + Number(reservation.children || 0), total, paid: advance, balance: reservation.balance, paymentStatus: reservation.paymentStatus, status: reservation.status, createdAt: reservation.createdAt });
      if (advance > 0) state.payments.push({ id: nextId(state, "payment"), bookingId: id, reservationId: id, clientId: client.id, amount: advance, method: req.body.paymentMethod || "EFECTIVO", concept: `Adelanto ${reservation.code}`, area: "RECEPCION", status: "APROBADO", createdAt: now() });
      audit(state, "RESERVAS", "CREAR", reservation.code, req.user.id);
      return hydrateReservation(state, reservation);
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});
app.put("/api/reservations/:id", async (req, res, next) => {
  if (dayDiff(req.body.checkInDate, req.body.checkOutDate) <= 0) return next(httpError(400, "La fecha de salida debe ser posterior a la fecha de entrada"));
  try { const result = await mutateState((state) => { const item = state.reservations.find((row) => row.id === Number(req.params.id)); if (!item) throw httpError(404, "Reserva no encontrada"); Object.assign(item, req.body, { clientId: Number(req.body.clientId), roomId: Number(req.body.roomId), totalPrice: Number(req.body.totalPrice), advance: Number(req.body.advance), balance: round(Number(req.body.totalPrice) - Number(req.body.advance)), updatedAt: now() }); const booking = state.bookings.find((row) => row.id === item.id); if (booking) Object.assign(booking, { clientId: item.clientId, roomId: item.roomId, checkIn: item.checkInDate, checkOut: item.checkOutDate, total: item.totalPrice, paid: item.advance, balance: item.balance, status: item.status }); audit(state, "RESERVAS", "EDITAR", item.code, req.user.id); return hydrateReservation(state, item); }); res.json(result); } catch (error) { next(error); }
});
app.delete("/api/reservations/:id", async (req, res, next) => {
  try { const result = await mutateState((state) => { const item = state.reservations.find((row) => row.id === Number(req.params.id)); if (!item) throw httpError(404, "Reserva no encontrada"); item.status = "CANCELADA"; const booking = state.bookings.find((row) => row.id === item.id); if (booking) booking.status = "CANCELADA"; audit(state, "RESERVAS", "CANCELAR", item.code, req.user.id); return hydrateReservation(state, item); }); res.json(result); } catch (error) { next(error); }
});

app.get("/api/checkin/search", async (req, res, next) => {
  try { const state = await readState(); const needle = String(req.query.search || "").toLowerCase(); res.json(state.reservations.map((item) => hydrateReservation(state, item)).filter((item) => !needle || JSON.stringify(item).toLowerCase().includes(needle))); } catch (error) { next(error); }
});
app.post("/api/checkin", async (req, res, next) => {
  try { const stay = await mutateState((state) => { const reservation = state.reservations.find((item) => item.id === Number(req.body.reservationId)); if (!reservation) throw httpError(404, "Reserva no encontrada"); if (reservation.stayId || reservation.status === "CHECKED_IN") throw httpError(409, "El check-in ya fue realizado"); if (["CANCELADA", "COMPLETADA"].includes(reservation.status)) throw httpError(409, "La reserva no admite check-in"); const id = nextId(state, "stay"); const item = { id, reservationId: reservation.id, clientId: reservation.clientId, roomId: reservation.roomId, checkInAt: now(), status: "ACTIVA", createdAt: now() }; state.stays.push(item); reservation.stayId = id; reservation.status = "CHECKED_IN"; const booking = state.bookings.find((row) => row.id === reservation.id); if (booking) booking.status = "CHECKED_IN"; const room = state.rooms.find((row) => row.id === reservation.roomId); if (room) room.status = "OCUPADA"; audit(state, "CHECK_IN", "REGISTRAR", reservation.code, req.user.id); return hydrateStay(state, item); }); res.status(201).json(stay); } catch (error) { next(error); }
});
app.get("/api/checkout/stays", async (_req, res, next) => {
  try { const state = await readState(); res.json(state.stays.filter((item) => item.status === "ACTIVA").map((item) => hydrateStay(state, item))); } catch (error) { next(error); }
});
app.post("/api/checkout", async (req, res, next) => {
  try { const result = await mutateState((state) => { const stay = state.stays.find((item) => item.id === Number(req.body.stayId)); if (!stay || stay.status !== "ACTIVA") throw httpError(404, "Estadia activa no encontrada"); const reservation = state.reservations.find((item) => item.id === stay.reservationId); const consumptions = state.orders.filter((item) => item.clientId === stay.clientId && item.roomId === stay.roomId && item.status !== "CANCELADO").reduce((sum, item) => sum + Number(item.total || 0), 0); const payments = state.payments.filter((item) => item.reservationId === reservation.id || item.bookingId === reservation.id || item.stayId === stay.id).reduce((sum, item) => sum + Number(item.amount || 0), 0); const due = Math.max(0, Number(reservation.totalPrice || 0) + consumptions - payments); const paymentAmount = Number(req.body.paymentAmount || 0); if (paymentAmount + 0.001 < due) throw httpError(409, `Falta cobrar S/ ${round(due - paymentAmount)}`); if (paymentAmount > 0) state.payments.push({ id: nextId(state, "payment"), stayId: stay.id, reservationId: reservation.id, bookingId: reservation.id, clientId: stay.clientId, amount: paymentAmount, method: req.body.paymentMethod || "EFECTIVO", concept: `Cierre ${reservation.code}`, area: "RECEPCION", status: "APROBADO", createdAt: now() }); stay.status = "FINALIZADA"; stay.checkOutAt = now(); reservation.status = "COMPLETADA"; reservation.balance = 0; reservation.paymentStatus = "PAGADO"; const booking = state.bookings.find((item) => item.id === reservation.id); if (booking) { booking.status = "FINALIZADA"; booking.balance = 0; booking.paymentStatus = "PAGADO"; } const pass = state.passes.find((item) => item.clientId === stay.clientId && item.status !== "REVOCADO"); state.entitlements.filter((item) => item.passId === pass?.id && item.bookingId === reservation.id && item.serviceCode === "HOSPEDAJE").forEach((item) => { item.status = "FINALIZADO"; item.finishedAt = now(); }); const room = state.rooms.find((item) => item.id === stay.roomId); if (room) room.status = "EN_LIMPIEZA"; const taskId = nextId(state, "task"); state.tasks.push({ id: taskId, code: code("LIM", taskId), roomId: room.id, room, assignedEmployeeId: null, assignedTo: null, priority: "ALTA", status: "PENDIENTE", evidences: [], operationalReports: [], createdAt: now() }); audit(state, "CHECK_OUT", "FINALIZAR", reservation.code, req.user.id); return hydrateStay(state, stay); }); res.json(result); } catch (error) { next(error); }
});

app.get("/api/dashboard", async (_req, res, next) => {
  try { const state = await readState(); const today = now().slice(0, 10); const income = state.payments.filter((item) => String(item.createdAt).slice(0, 10) === today).reduce((sum, item) => sum + Number(item.amount), 0); const activeStays = state.stays.filter((item) => item.status === "ACTIVA"); res.json({ metrics: { incomeToday: income, occupiedRooms: state.rooms.filter((item) => item.status === "OCUPADA").length, availableRooms: state.rooms.filter((item) => item.status === "LIBRE").length, reservationsToday: state.reservations.filter((item) => String(item.checkInDate).slice(0, 10) === today).length, checkInsToday: state.stays.filter((item) => String(item.checkInAt).slice(0, 10) === today).length, checkOutsToday: state.stays.filter((item) => String(item.checkOutAt).slice(0, 10) === today).length, noShow: state.reservations.filter((item) => item.status === "NO_SHOW").length, hostedGuests: activeStays.reduce((sum, stay) => { const reservation = state.reservations.find((item) => item.id === stay.reservationId); return sum + Number(reservation?.adults || 1) + Number(reservation?.children || 0); }, 0), incidentsOpen: state.requests.filter((item) => !["RESUELTO", "CERRADO"].includes(item.status)).length, incidentsHighPriority: state.requests.filter((item) => !["RESUELTO", "CERRADO"].includes(item.status) && ["ALTA", "CRITICA"].includes(item.priority)).length }, charts: { income: [{ time: "08:00", amount: 0 }, { time: "Ahora", amount: income }], salesByArea: groupPayments(state) }, modules: { cleaning: state.tasks.filter((item) => item.status !== "FINALIZADA"), orders: state.orders.filter((item) => !["ENTREGADO", "CANCELADO"].includes(item.status)) }, upcomingEvents: state.events.filter((item) => item.status !== "CANCELADO"), lowStockProducts: state.inventory.filter((item) => item.stock <= item.minStock) }); } catch (error) { next(error); }
});
app.get("/api/rooms", async (_req, res, next) => { try { const state = await readState(); res.json({ rooms: state.rooms }); } catch (error) { next(error); } });
app.get("/api/rooms/:id/check-availability", async (req, res, next) => { try { const state = await readState(); const occupied = state.bookings.some((item) => item.roomId === Number(req.params.id) && overlaps(req.query.checkIn, req.query.checkOut, item.checkIn, item.checkOut)); res.json({ available: !occupied, message: occupied ? "Habitación ocupada en esas fechas" : "Habitación disponible" }); } catch (error) { next(error); } });
app.get("/api/clients/search", resourceSearch("clients"));
app.get("/api/pool/client-search", resourceSearch("clients"));
app.get("/api/roles/permissions", async (_req, res, next) => { try { const state = await readState(); const map = new Map(); state.roles.flatMap((item) => item.permissions || []).forEach((permission) => map.set(permission.id, permission)); res.json([...map.values()].sort((a, b) => a.id - b.id)); } catch (error) { next(error); } });
app.get("/api/reports/products", async (req, res, next) => { try { const state = await readState(); res.json(state.inventory.filter((item) => !req.query.area || item.area === req.query.area)); } catch (error) { next(error); } });
app.get("/api/reports", async (req, res, next) => { try { const state = await readState(); const search = String(req.query.search || "").toLowerCase(); const rows = state.requests.filter((item) => (!req.query.area || item.area === req.query.area) && (!req.query.type || item.type === req.query.type) && (!req.query.priority || item.priority === req.query.priority) && (!req.query.status || item.status === req.query.status) && (!req.query.from || String(item.createdAt).slice(0, 10) >= req.query.from) && (!search || JSON.stringify(item).toLowerCase().includes(search))); res.json({ reports: rows, summary: summaryReports(rows) }); } catch (error) { next(error); } });
app.get("/api/inventory/summary", async (req, res, next) => { try { const state = await readState(); const rows = state.inventory.filter((item) => !req.query.area || item.area === req.query.area); res.json({ totalProducts: rows.length, lowStock: rows.filter((item) => item.stock <= item.minStock).length, noStock: rows.filter((item) => item.stock <= 0).length, value: round(rows.reduce((sum, item) => sum + item.stock * item.cost, 0)) }); } catch (error) { next(error); } });
app.get("/api/inventory/categories", (_req, res) => res.json([{ id: 1, name: "Alimentos" }, { id: 2, name: "Bebidas" }]));
app.get("/api/inventory", async (req, res, next) => { try { const state = await readState(); const search = String(req.query.search || "").toLowerCase(); const rows = state.inventory.map(hydrateProduct).filter((item) => (!req.query.area || item.area === req.query.area) && (!search || item.name.toLowerCase().includes(search)) && (!req.query.categoryId || item.categoryId === Number(req.query.categoryId)) && (!req.query.status || item.stockStatus === req.query.status)); res.json(rows); } catch (error) { next(error); } });
app.get("/api/inventory/production-dashboard", async (req, res, next) => {
  try {
    const state = await readState(); const area = req.query.area || "RESTAURANTE"; const date = req.query.date || now().slice(0, 10);
    const products = state.inventory.filter((item) => item.area === area).map(hydrateProduct);
    const recipes = state.menuItems.filter((item) => item.area === area).map((item) => hydrateMenuItem(state, item));
    const productions = state.productions.filter((item) => item.area === area && String(item.createdAt).slice(0, 10) === date);
    const waste = state.wasteRecords.filter((item) => item.area === area && String(item.createdAt).slice(0, 10) === date);
    const closing = state.inventoryClosings.find((item) => item.area === area && item.date === date) || null;
    res.json({ area, date, products, recipes, productions, waste, closing, metrics: { producedPortions: round(productions.reduce((sum, item) => sum + Number(item.portions || 0), 0)), wasteCost: round(waste.reduce((sum, item) => sum + Number(item.cost || 0), 0)), lowStock: products.filter((item) => item.stockStatus !== "OK").length, pendingCount: closing ? 0 : products.length } });
  } catch (error) { next(error); }
});
app.post("/api/inventory/productions", async (req, res, next) => {
  try { const result = await mutateState((state) => { const menu = state.menuItems.find((item) => item.id === Number(req.body.menuItemId) && item.area === req.body.area); if (!menu) throw httpError(404, "Receta no encontrada"); const portions = Math.max(1, Number(req.body.portions || 1)); const ingredients = (menu.recipe || []).map((line) => { const product = state.inventory.find((item) => item.id === line.inventoryId); const quantity = round(Number(line.quantity) * portions); if (!product || Number(product.stock) < quantity) throw httpError(409, `Stock insuficiente de ${product?.name || "ingrediente"}`); return { product, quantity }; }); ingredients.forEach(({ product, quantity }) => { const beforeQty = Number(product.stock); product.stock = round(beforeQty - quantity); state.inventoryMovements.unshift({ id: nextId(state, "movement"), productId: product.id, product: { ...product }, type: "PRODUCCION", quantity, beforeQty, afterQty: product.stock, reason: `${portions} porciones de ${menu.name}`, createdById: req.user.id, createdAt: now() }); }); const item = { id: nextId(state, "production"), area: menu.area, menuItemId: menu.id, menuItemName: menu.name, portions, batch: req.body.batch || `LOT-${Date.now().toString().slice(-6)}`, responsibleId: req.user.id, createdAt: now() }; state.productions.unshift(item); audit(state, "INVENTARIO", "PRODUCCION", `${menu.name}: ${portions} porciones`, req.user.id); return item; }); res.status(201).json(result); } catch (error) { next(error); }
});
app.post("/api/inventory/waste", async (req, res, next) => {
  try { const result = await mutateState((state) => { const product = state.inventory.find((item) => item.id === Number(req.body.productId) && item.area === req.body.area); if (!product) throw httpError(404, "Insumo no encontrado"); const quantity = Number(req.body.quantity || 0); if (quantity <= 0 || quantity > Number(product.stock)) throw httpError(409, "Cantidad de merma no válida"); const beforeQty = Number(product.stock); product.stock = round(beforeQty - quantity); const item = { id: nextId(state, "waste"), area: product.area, productId: product.id, productName: product.name, quantity, unit: product.unit, reason: req.body.reason || "DERRAME", detail: req.body.detail || "", cost: round(quantity * Number(product.cost || 0)), responsibleId: req.user.id, createdAt: now() }; state.wasteRecords.unshift(item); state.inventoryMovements.unshift({ id: nextId(state, "movement"), productId: product.id, product: { ...product }, type: "MERMA", quantity, beforeQty, afterQty: product.stock, reason: item.reason, createdById: req.user.id, createdAt: item.createdAt }); audit(state, "INVENTARIO", "MERMA", `${product.name}: ${quantity} ${product.unit}`, req.user.id); return item; }); res.status(201).json(result); } catch (error) { next(error); }
});
app.post("/api/inventory/daily-close", async (req, res, next) => {
  try { const result = await mutateState((state) => { const area = req.body.area; const date = req.body.date || now().slice(0, 10); if (state.inventoryClosings.some((item) => item.area === area && item.date === date)) throw httpError(409, "El cierre del área ya fue registrado"); const counts = (req.body.counts || []).map((entry) => { const product = state.inventory.find((item) => item.id === Number(entry.productId) && item.area === area); if (!product) throw httpError(400, "Producto no válido en el conteo"); const expected = Number(product.stock); const actual = Number(entry.actual); const variance = round(actual - expected); product.stock = actual; return { productId: product.id, productName: product.name, unit: product.unit, expected, actual, variance, varianceCost: round(variance * Number(product.cost || 0)) }; }); const item = { id: nextId(state, "closing"), area, date, counts, varianceCost: round(counts.reduce((sum, row) => sum + row.varianceCost, 0)), notes: req.body.notes || "", responsibleId: req.user.id, createdAt: now() }; state.inventoryClosings.unshift(item); audit(state, "INVENTARIO", "CIERRE_DIARIO", `${area} ${date}`, req.user.id); return item; }); res.status(201).json(result); } catch (error) { next(error); }
});
app.get("/api/events/spaces", (_req, res) => res.json(eventSpaces()));
app.get("/api/configuracion", async (_req, res, next) => { try { const state = await readState(); res.json([state.settings]); } catch (error) { next(error); } });
app.get("/api/caja", async (_req, res, next) => { try { const state = await readState(); const paymentRows = state.payments.map((item) => ({ ...hydratePayment(state, item), type: "INGRESO" })); const movements = [...state.cashMovements, ...paymentRows].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))); const income = movements.filter((item) => item.type !== "EGRESO").reduce((sum, item) => sum + Number(item.amount), 0); const expenses = movements.filter((item) => item.type === "EGRESO").reduce((sum, item) => sum + Number(item.amount), 0); res.json({ summary: { income, expenses, balance: round(income - expenses) }, movements }); } catch (error) { next(error); } });

app.get("/api/cleaning/tasks", async (req, res, next) => { try { const state = await readState(); res.json(state.tasks.filter((item) => !req.query.status || item.status === req.query.status).map((item) => hydrateTask(state, item))); } catch (error) { next(error); } });
app.patch("/api/cleaning/tasks/:id/start", taskStatus("EN_LIMPIEZA"));
app.patch("/api/cleaning/tasks/:id/finish", taskStatus("FINALIZADA"));
app.post("/api/cleaning/tasks/:id/evidence", async (req, res, next) => { try { const result = await mutateState((state) => { const task = state.tasks.find((item) => item.id === Number(req.params.id)); if (!task) throw httpError(404, "Tarea no encontrada"); task.evidences ||= []; const entries = (req.body.files?.length ? req.body.files : [{ fileUrl: "/demo-evidence.svg" }]).map((file, index) => ({ id: Date.now() + index, ...file, description: req.body.description || "Evidencia", createdAt: now() })); task.evidences.push(...entries); audit(state, "LIMPIEZA", "EVIDENCIA", task.code, req.user.id); return hydrateTask(state, task); }); res.status(201).json(result); } catch (error) { next(error); } });
app.post("/api/cleaning/tasks/:id/report", async (req, res, next) => { try { const result = await mutateState((state) => { const task = state.tasks.find((item) => item.id === Number(req.params.id)); if (!task) throw httpError(404, "Tarea no encontrada"); const report = createReport(state, { ...req.body, area: "LIMPIEZA", location: `Habitacion ${task.room?.number || task.roomId}`, requiresMaintenance: ["MANTENIMIENTO", "DANO_INFRAESTRUCTURA"].includes(req.body.type) }); task.operationalReports ||= []; task.operationalReports.unshift(report); return report; }); res.status(201).json(result); } catch (error) { next(error); } });
app.post(["/api/cleaning/evidence/upload", "/api/reports/evidence/upload"], express.raw({ type: () => true, limit: "10mb" }), (_req, res) => res.json({ files: [{ fileUrl: "/demo-evidence.svg", imageUrl: "/demo-evidence.svg", name: "evidencia-demo.svg" }] }));
app.get("/demo-evidence.svg", (_req, res) => { res.type("svg").send(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="100%" height="100%" fill="#e7f4ec"/><rect x="80" y="80" width="480" height="260" rx="28" fill="#0f3d2e"/><text x="320" y="195" text-anchor="middle" fill="#f5a623" font-size="34" font-family="Arial" font-weight="700">PARK PLAZA</text><text x="320" y="245" text-anchor="middle" fill="white" font-size="22" font-family="Arial">Evidencia operativa demo</text></svg>`); });

app.post("/api/reports", async (req, res, next) => { try { const result = await mutateState((state) => createReport(state, req.body)); res.status(201).json(result); } catch (error) { next(error); } });
app.patch("/api/reports/:id/status", async (req, res, next) => { try { const result = await mutateState((state) => { const report = state.requests.find((item) => item.id === Number(req.params.id)); if (!report) throw httpError(404, "Reporte no encontrado"); Object.assign(report, req.body, { updatedAt: now() }); if (req.body.status === "EN_REVISION") { report.startedAt ||= now(); report.assignedToId = req.user.id; report.assignedTo = { id: req.user.id, firstName: req.user.firstName, lastName: req.user.lastName }; } if (req.body.status === "RESUELTO") { report.resolvedAt = now(); report.resolvedById = req.user.id; report.resolvedBy = { id: req.user.id, firstName: req.user.firstName, lastName: req.user.lastName }; } audit(state, "REPORTES", "ESTADO", `${report.code}: ${report.status}`, req.user.id); return report; }); res.json(result); } catch (error) { next(error); } });
app.post("/api/reports/:id/evidence", async (req, res, next) => { try { const result = await mutateState((state) => { const report = state.requests.find((item) => item.id === Number(req.params.id)); if (!report) throw httpError(404, "Reporte no encontrado"); report.evidences ||= []; report.evidences.push(...(req.body.files || [])); return report; }); res.status(201).json(result); } catch (error) { next(error); } });

app.get("/api/inventory/movements", async (req, res, next) => { try { const state = await readState(); res.json(state.inventoryMovements.filter((item) => (!req.query.area || item.product?.area === req.query.area) && (!req.query.productId || item.productId === Number(req.query.productId)) && (!req.query.type || item.type === req.query.type))); } catch (error) { next(error); } });
app.post(["/api/inventory/entries", "/api/inventory/exits", "/api/inventory/adjustments"], async (req, res, next) => { try { const movement = await mutateState((state) => { const product = state.inventory.find((item) => item.id === Number(req.body.productId)); if (!product) throw httpError(404, "Producto no encontrado"); const beforeQty = Number(product.stock); const type = req.path.endsWith("entries") ? "ENTRADA" : req.path.endsWith("exits") ? "SALIDA" : "AJUSTE"; const quantity = Number(req.body.quantity); const afterQty = type === "ENTRADA" ? beforeQty + quantity : type === "SALIDA" ? beforeQty - quantity : quantity; if (afterQty < 0) throw httpError(409, "Stock insuficiente"); product.stock = round(afterQty); if (req.body.cost) product.cost = Number(req.body.cost); const item = { id: nextId(state, "movement"), productId: product.id, product: { ...product }, type, quantity, beforeQty, afterQty: product.stock, reason: req.body.reason || "Movimiento manual", reference: req.body.reference || "", createdById: req.user.id, createdAt: now() }; state.inventoryMovements.unshift(item); audit(state, "INVENTARIO", type, product.name, req.user.id); return item; }); res.status(201).json(movement); } catch (error) { next(error); } });

app.post("/api/cochera/entries", async (req, res, next) => { try { const result = await mutateState((state) => { const space = state.cochera.find((item) => item.id === Number(req.body.spaceId)); if (!space || space.status === "OCUPADO") throw httpError(409, "Espacio no disponible"); const entry = { id: Date.now(), ...req.body, spaceId: space.id, clientId: req.body.clientId ? Number(req.body.clientId) : null, startedAt: now(), status: "ACTIVO" }; space.status = "OCUPADO"; space.entries = [hydrateParkingEntry(state, entry)]; audit(state, "COCHERA", "INGRESO", `${space.code} ${entry.plate}`, req.user.id); return space; }); res.status(201).json(result); } catch (error) { next(error); } });
app.patch("/api/cochera/entries/:id/finish", async (req, res, next) => { try { const result = await mutateState((state) => { const space = state.cochera.find((item) => item.entries?.some((entry) => entry.id === Number(req.params.id))); if (!space) throw httpError(404, "Ingreso vehicular no encontrado"); const entry = space.entries.find((item) => item.id === Number(req.params.id)); entry.status = "FINALIZADO"; entry.finishedAt = now(); space.entries = []; space.status = "LIBRE"; audit(state, "COCHERA", "SALIDA", space.code, req.user.id); return space; }); res.json(result); } catch (error) { next(error); } });

app.patch("/api/compras/:id/receive", async (req, res, next) => { try { const result = await mutateState((state) => { const purchase = state.compras.find((item) => item.id === Number(req.params.id)); if (!purchase) throw httpError(404, "Compra no encontrada"); if (purchase.status === "RECIBIDA") return purchase; for (const line of purchase.items || []) { const product = state.inventory.find((item) => item.id === Number(line.productId)); if (!product) continue; const beforeQty = Number(product.stock); product.stock = round(beforeQty + Number(line.quantity)); state.inventoryMovements.unshift({ id: nextId(state, "movement"), productId: product.id, product: { ...product }, type: "ENTRADA_COMPRA", quantity: Number(line.quantity), beforeQty, afterQty: product.stock, reason: `Compra #${purchase.id}`, createdById: req.user.id, createdAt: now() }); } purchase.status = "RECIBIDA"; purchase.receivedAt = now(); audit(state, "COMPRAS", "RECIBIR", `Compra ${purchase.id}`, req.user.id); return purchase; }); res.json(result); } catch (error) { next(error); } });

app.post("/api/caja/movements", async (req, res, next) => { try { const result = await mutateState((state) => { const item = { id: Date.now(), ...req.body, amount: Number(req.body.amount), createdAt: now() }; state.cashMovements.unshift(item); audit(state, "CAJA", item.type, item.concept, req.user.id); return item; }); res.status(201).json(result); } catch (error) { next(error); } });
app.put("/api/configuracion", async (req, res, next) => { try { const result = await mutateState((state) => { state.settings = { ...state.settings, ...req.body, taxRate: Number(req.body.taxRate ?? state.settings.taxRate), updatedAt: now() }; audit(state, "CONFIGURACION", "EDITAR", "Parametros del hotel", req.user.id); return state.settings; }); res.json(result); } catch (error) { next(error); } });

app.post("/api/events", async (req, res, next) => { try { const result = await mutateState((state) => createEvent(state, req.body, req.user.id)); res.status(201).json(result); } catch (error) { next(error); } });
app.put("/api/events/:id", async (req, res, next) => { try { const result = await mutateState((state) => { const item = state.events.find((row) => row.id === Number(req.params.id)); if (!item) throw httpError(404, "Evento no encontrado"); const space = eventSpaces().find((row) => row.id === Number(req.body.spaceId)); const client = state.clients.find((row) => row.id === Number(req.body.clientId)); const conflict = state.events.some((row) => row.id !== item.id && row.spaceId === space.id && row.status !== "CANCELADO" && overlaps(req.body.startsAt, req.body.endsAt, row.startsAt, row.endsAt)); if (conflict) throw httpError(409, "El espacio ya esta reservado en ese horario"); Object.assign(item, req.body, { clientId: client.id, client, spaceId: space.id, space, price: Number(req.body.price), advance: Number(req.body.advance), balance: round(Number(req.body.price) - Number(req.body.advance)), updatedAt: now() }); audit(state, "EVENTOS", "EDITAR", item.code, req.user.id); return item; }); res.json(result); } catch (error) { next(error); } });
app.patch("/api/events/:id/status", async (req, res, next) => { try { const result = await mutateState((state) => { const item = state.events.find((row) => row.id === Number(req.params.id)); if (!item) throw httpError(404, "Evento no encontrado"); item.status = req.body.status; item.updatedAt = now(); audit(state, "EVENTOS", "ESTADO", `${item.code}: ${item.status}`, req.user.id); return item; }); res.json(result); } catch (error) { next(error); } });
app.post("/api/events/:id/payments", async (req, res, next) => { try { const result = await mutateState((state) => { const item = state.events.find((row) => row.id === Number(req.params.id)); if (!item) throw httpError(404, "Evento no encontrado"); const amount = Number(req.body.amount); if (amount <= 0 || amount > item.balance) throw httpError(409, "Monto de pago no valido"); const payment = { id: nextId(state, "payment"), eventId: item.id, clientId: item.clientId, amount, method: req.body.method || "EFECTIVO", reference: req.body.reference || "", concept: `Pago evento ${item.name}`, area: "EVENTOS", status: "APROBADO", createdAt: now() }; state.payments.push(payment); item.advance = round(Number(item.advance) + amount); item.balance = round(Number(item.price) - item.advance); if (item.balance <= 0) { item.status = "CONFIRMADO"; createEventCateringOrder(state, item); } audit(state, "PAGOS", "EVENTO", item.code, req.user.id); return hydratePayment(state, payment); }); res.status(201).json(result); } catch (error) { next(error); } });

app.post("/api/pagos", async (req, res, next) => { try { const result = await mutateState((state) => registerPayment(state, req.body, req.user.id)); res.status(201).json(result); } catch (error) { next(error); } });
app.post("/api/facturacion", async (req, res, next) => { try { const result = await mutateState((state) => { const payment = state.payments.find((item) => item.id === Number(req.body.paymentId)); if (!payment) throw httpError(404, "Pago no encontrado"); if (payment.invoiceId) throw httpError(409, "El pago ya tiene comprobante"); const id = nextId(state, "invoice"); const item = { id, ...req.body, clientId: Number(req.body.clientId || payment.clientId), number: String(id).padStart(8, "0"), subtotal: Number(req.body.subtotal), tax: Number(req.body.tax), total: Number(req.body.total), status: "EMITIDO", issuedAt: now() }; state.facturacion.push(item); payment.invoiceId = id; audit(state, "FACTURACION", "EMITIR", `${item.series}-${item.number}`, req.user.id); return hydrateInvoice(state, item); }); res.status(201).json(result); } catch (error) { next(error); } });

app.post("/api/usuarios", async (req, res, next) => { try { const result = await mutateState((state) => saveUser(state, null, req.body, req.user.id)); res.status(201).json(result); } catch (error) { next(error); } });
app.put("/api/usuarios/:id", async (req, res, next) => { try { const result = await mutateState((state) => saveUser(state, Number(req.params.id), req.body, req.user.id)); res.json(result); } catch (error) { next(error); } });
app.put("/api/roles/:id/permissions", async (req, res, next) => { try { const result = await mutateState((state) => { const role = state.roles.find((item) => item.id === Number(req.params.id)); if (!role) throw httpError(404, "Rol no encontrado"); const catalog = state.roles.find((item) => item.name === "ADMINISTRADOR")?.permissions || []; role.permissions = catalog.filter((permission) => req.body.permissionIds.map(Number).includes(permission.id)); state.users.filter((user) => user.role === role.name).forEach((user) => { user.permissions = role.permissions.map((permission) => permission.code); }); audit(state, "ROLES", "PERMISOS", role.name, req.user.id); return hydrateRole(role); }); res.json(result); } catch (error) { next(error); } });

app.post("/api/pool", async (req, res, next) => { try { const result = await mutateState((state) => { const client = state.clients.find((item) => item.id === Number(req.body.clientId)); if (!client) throw httpError(404, "Cliente no encontrado"); const id = Date.now(); const entry = { id, qrCode: `MAN-${String(id).slice(-6)}`, clientId: client.id, client, type: req.body.type || "HUESPED", people: Number(req.body.people || 1), status: "ACTIVO", enteredAt: now(), employeeId: req.user.id }; state.poolEntries.unshift(entry); audit(state, "PISCINA", "INGRESO_MANUAL", `${entry.people} personas`, req.user.id); return entry; }); res.status(201).json(result); } catch (error) { next(error); } });
app.patch("/api/pool/:id/finish", async (req, res, next) => { try { const result = await mutateState((state) => { const entry = state.poolEntries.find((item) => item.id === Number(req.params.id)); if (!entry) throw httpError(404, "Ingreso no encontrado"); entry.status = "FINALIZADO"; entry.finishedAt = now(); return entry; }); res.json(result); } catch (error) { next(error); } });
app.get("/api/pool/reports", async (_req, res, next) => { try { const state = await readState(); res.json(state.poolReports); } catch (error) { next(error); } });
app.post("/api/pool/reports", async (req, res, next) => { try { const result = await mutateState((state) => { const item = { id: Date.now(), ...req.body, clientId: Number(req.body.clientId || 0) || null, status: "PENDIENTE", createdAt: now() }; state.poolReports.unshift(item); audit(state, "PISCINA", "REPORTE", item.description, req.user.id); return item; }); res.status(201).json(result); } catch (error) { next(error); } });

const resourceMap = { clients: "clients", events: "events", restaurante: "orders", bartender: "orders", cleaning: "tasks", products: "inventory", proveedores: "proveedores", compras: "compras", orders: "orders", cochera: "cochera", pagos: "payments", facturacion: "facturacion", auditoria: "audit", usuarios: "users", roles: "roles", pool: "poolEntries" };
app.get("/api/:resource", async (req, res, next) => { try { const state = await readState(); const key = resourceMap[req.params.resource]; if (!key) return res.status(404).json({ message: "Recurso no encontrado" }); let rows = state[key]; if (["restaurante", "bartender"].includes(req.params.resource)) rows = rows.filter((item) => item.area === req.params.resource.toUpperCase()); if (req.query.status) rows = rows.filter((item) => item.status === req.query.status); const hydrators = { products: (item) => hydrateProduct(item), pagos: (item) => hydratePayment(state, item), facturacion: (item) => hydrateInvoice(state, item), usuarios: (item) => hydrateUser(state, item), roles: (item) => hydrateRole(item), auditoria: (item) => ({ ...item, user: state.users.find((user) => user.id === item.userId) }), compras: (item) => ({ ...item, supplier: state.proveedores.find((supplier) => supplier.id === Number(item.supplierId)) }), cochera: (item) => ({ ...item, entries: (item.entries || []).map((entry) => hydrateParkingEntry(state, entry)) }) }; res.json(rows.map(hydrators[req.params.resource] || ((item) => item))); } catch (error) { next(error); } });
app.post("/api/:resource", async (req, res, next) => { try { const key = resourceMap[req.params.resource]; if (!key) return res.status(404).json({ message: "Recurso no encontrado" }); const item = await mutateState((state) => { const id = Math.max(0, ...state[key].map((row) => Number(row.id) || 0)) + 1; let value = { id, ...req.body, createdAt: now() }; if (req.params.resource === "products") value = { ...value, categoryId: Number(req.body.categoryId || 1), stock: Number(req.body.stock || 0), reserved: 0, minStock: Number(req.body.minStock || 0), cost: Number(req.body.cost || 0), price: Number(req.body.price || 0) }; if (req.params.resource === "compras") value = { ...value, supplierId: Number(req.body.supplierId), items: (req.body.items || []).map((line) => ({ ...line, productId: Number(line.productId), quantity: Number(line.quantity), cost: Number(line.cost) })), total: round((req.body.items || []).reduce((sum, line) => sum + Number(line.quantity) * Number(line.cost), 0)), status: "PENDIENTE" }; state[key].push(value); audit(state, req.params.resource.toUpperCase(), "CREAR", String(value.name || value.code || value.id), req.user.id); return value; }); res.status(201).json(item); } catch (error) { next(error); } });
app.all("/api/*", (req, res) => res.status(404).json({ message: `La operacion ${req.method} ${req.path} aun no existe` }));

app.use((error, _req, res, _next) => { console.error(error); res.status(error.status || 500).json({ message: error.status ? error.message : "Error interno del servidor", details: process.env.NODE_ENV === "production" ? undefined : error.stack }); });

async function clientAuth(req, res, next) { try { const payload = jwt.verify(req.headers.authorization?.replace(/^Bearer\s+/i, "") || "", jwtSecret); if (payload.kind !== "CLIENT") throw new Error(); const state = await readState(); req.client = state.clients.find((item) => item.id === Number(payload.sub)); if (!req.client || ["BLOQUEADO", "INACTIVO"].includes(req.client.status)) throw new Error(); next(); } catch { res.status(401).json({ message: "Identificación del cliente no válida o cuenta deshabilitada" }); } }
async function staffAuth(req, res, next) { try { const payload = jwt.verify(req.headers.authorization?.replace(/^Bearer\s+/i, "") || "", jwtSecret); if (payload.kind !== "STAFF") throw new Error(); const state = await readState(); req.user = state.users.find((item) => item.id === Number(payload.sub)); if (!req.user) throw new Error(); next(); } catch { res.status(401).json({ message: "Sesión no válida o expirada" }); } }
function hydratePass(state, pass) { return { ...pass, client: state.clients.find((item) => item.id === pass.clientId), entitlements: state.entitlements.filter((item) => item.passId === pass.id).map((item) => ({ ...item, booking: state.bookings.find((booking) => booking.id === item.bookingId) })) }; }
function compact(value) { return Object.fromEntries(Object.entries(value || {}).filter(([, item]) => item !== undefined && item !== "")); }
function randomCode() { return Math.random().toString(36).slice(2, 8).toUpperCase(); }
function normalizeDocument(value) { return String(value || "").trim().replace(/\s+/g, "").toUpperCase(); }
function round(value) { return Math.round(Number(value) * 100) / 100; }
function dayDiff(from, to) { return Math.ceil((new Date(to) - new Date(from)) / 86400000); }
function overlaps(aStart, aEnd, bStart, bEnd) { if (!aStart || !aEnd || !bStart || !bEnd) return false; return new Date(aStart) < new Date(bEnd) && new Date(aEnd) > new Date(bStart); }
function httpError(status, message) { const error = new Error(message); error.status = status; return error; }
function audit(state, module, action, detail, userId) { const id = nextId(state, "audit"); state.audit.unshift({ id, module, action, detail, userId, createdAt: now() }); }
function resourceSearch(key) { return async (req, res, next) => { try { const state = await readState(); const query = String(req.query.q || "").toLowerCase(); res.json(state[key].filter((item) => JSON.stringify(item).toLowerCase().includes(query))); } catch (error) { next(error); } }; }
function reserveIngredients(state, items) { for (const item of items) for (const recipe of item.recipe) { const inventory = state.inventory.find((row) => row.id === recipe.inventoryId); const needed = recipe.quantity * item.quantity; if (!inventory || inventory.stock - inventory.reserved < needed) throw httpError(409, `Stock insuficiente de ${inventory?.name || "un ingrediente"}`); inventory.reserved = round(inventory.reserved + needed); } }
function releaseIngredients(state, items) { for (const item of items) for (const recipe of item.recipe) { const inventory = state.inventory.find((row) => row.id === recipe.inventoryId); inventory.reserved = Math.max(0, round(inventory.reserved - recipe.quantity * item.quantity)); } }
function consumeIngredients(state, items) { for (const item of items) for (const recipe of item.recipe) { const inventory = state.inventory.find((row) => row.id === recipe.inventoryId); const used = recipe.quantity * item.quantity; inventory.reserved = Math.max(0, round(inventory.reserved - used)); inventory.stock = Math.max(0, round(inventory.stock - used)); } }
async function attendanceAction(req, action) { return mutateState((state) => { const employeeId = Number(req.body.employeeId || req.user.id); const employee = state.employees.find((item) => item.id === employeeId); if (!employee) throw httpError(404, "Empleado no encontrado"); const date = now().slice(0, 10); let record = [...state.attendance].reverse().find((item) => item.employeeId === employeeId && item.date === date && item.checkIn && !item.checkOut); if (action === "INGRESO") { if (record) throw httpError(409, "El ingreso ya fue registrado"); const id = nextId(state, "attendance"); record = { id, employeeId, date, checkIn: now(), checkOut: null, status: "EN_TURNO" }; state.attendance.push(record); employee.attendanceStatus = "EN_TURNO"; } else { if (!record) throw httpError(409, "No existe un turno abierto"); record.checkOut = now(); record.status = "SALIDA_REGISTRADA"; employee.attendanceStatus = "FUERA_DE_TURNO"; } audit(state, "ASISTENCIA", action, `${employee.firstName} ${employee.lastName}`, req.user.id); return record; }); }
function groupPayments(state) { const groups = state.bookings.reduce((acc, booking) => { acc[booking.serviceCode] = (acc[booking.serviceCode] || 0) + booking.paid; return acc; }, {}); return Object.entries(groups).map(([area, total]) => ({ area, total })); }
function summaryReports(rows) { return { open: rows.filter((item) => item.status === "PENDIENTE").length, review: rows.filter((item) => item.status === "EN_REVISION").length, resolved: rows.filter((item) => item.status === "RESUELTO").length, high: rows.filter((item) => ["ALTA", "CRITICA"].includes(item.priority)).length }; }

async function updateOrderStatus(req, res, next) {
  try {
    const order = await mutateState((state) => {
      const item = state.orders.find((row) => row.id === Number(req.params.id));
      if (!item) throw httpError(404, "Pedido no encontrado");
      const target = req.body.status;
      if (target === "CANCELADO" && !["ENTREGADO", "CANCELADO"].includes(item.status)) releaseIngredients(state, item.items);
      if (target === "ENTREGADO" && item.status !== "ENTREGADO") consumeIngredients(state, item.items);
      item.status = target; item.estimatedMinutes = Number(req.body.estimatedMinutes || item.estimatedMinutes); item.updatedAt = now();
      audit(state, "PEDIDOS", "ESTADO", `${item.code}: ${target}`, req.user.id);
      return item;
    });
    res.json(order);
  } catch (error) { next(error); }
}

function hydrateReservation(state, reservation) {
  const stay = state.stays.find((item) => item.id === reservation.stayId || item.reservationId === reservation.id);
  const checkInDate = reservation.checkInDate || reservation.checkIn || reservation.date || null;
  const checkOutDate = reservation.checkOutDate || reservation.checkOut || checkInDate;
  return { ...reservation, checkInDate, checkOutDate, adults: Number(reservation.adults ?? reservation.people ?? 1), children: Number(reservation.children || 0), totalPrice: Number(reservation.totalPrice ?? reservation.total ?? 0), advance: Number(reservation.advance ?? reservation.paid ?? 0), balance: Number(reservation.balance || 0), client: state.clients.find((item) => item.id === Number(reservation.clientId)), room: state.rooms.find((item) => item.id === Number(reservation.roomId)) || reservation.room, stay: stay ? { ...stay, room: state.rooms.find((item) => item.id === stay.roomId) } : null };
}

function hydrateClient(state, client) {
  const reservations = state.reservations.filter((item) => item.clientId === client.id).map((item) => hydrateReservation(state, item));
  const serviceBookings = state.bookings.filter((item) => item.clientId === client.id && item.serviceCode !== "HOSPEDAJE");
  const stays = state.stays.filter((item) => item.clientId === client.id).map((item) => ({ ...item, room: state.rooms.find((room) => room.id === item.roomId) }));
  const events = state.events.filter((item) => item.clientId === client.id);
  const passes = state.passes.filter((item) => item.clientId === client.id).map((pass) => hydratePass(state, pass));
  const entitlements = passes.flatMap((pass) => pass.entitlements);
  const activeServices = entitlements.filter((item) => ["ACTIVO", "PENDIENTE"].includes(item.status));
  const accessStatus = entitlements.some((item) => item.status === "ACTIVO") ? "ACTIVO" : entitlements.some((item) => item.status === "PENDIENTE") ? "PENDIENTE" : "SIN_SERVICIOS";
  return { ...client, reservations, serviceBookings, stays, events, passes, activeServices, accessStatus };
}

function hydrateStay(state, stay, includeReservation = true) {
  const reservation = state.reservations.find((item) => item.id === stay.reservationId);
  return { ...stay, client: state.clients.find((item) => item.id === stay.clientId), room: state.rooms.find((item) => item.id === stay.roomId), reservation: includeReservation ? hydrateReservation(state, { ...reservation, stayId: null }) : undefined, consumptions: state.orders.filter((item) => item.clientId === stay.clientId && item.roomId === stay.roomId && item.status !== "CANCELADO").map((item) => ({ id: item.id, code: item.code, amount: item.total, area: item.area, status: item.status })), payments: state.payments.filter((item) => item.stayId === stay.id || item.reservationId === stay.reservationId || item.bookingId === stay.reservationId).map((item) => hydratePayment(state, item)) };
}

function hydratePayment(state, payment) {
  const reservation = state.reservations.find((item) => item.id === Number(payment.reservationId || payment.bookingId));
  const stay = state.stays.find((item) => item.id === Number(payment.stayId));
  const event = state.events.find((item) => item.id === Number(payment.eventId));
  return { ...payment, client: state.clients.find((item) => item.id === Number(payment.clientId)), reservation: reservation ? { ...reservation, client: state.clients.find((item) => item.id === reservation.clientId), room: state.rooms.find((item) => item.id === reservation.roomId) } : null, stay: stay ? { ...stay, room: state.rooms.find((item) => item.id === stay.roomId) } : null, event, invoice: state.facturacion.find((item) => item.id === payment.invoiceId) || null, concept: payment.concept || (reservation ? `Pago ${reservation.code}` : event ? `Pago evento ${event.name}` : "Pago de servicio"), area: payment.area || (event ? "EVENTOS" : "RECEPCION"), method: payment.method || "EFECTIVO" };
}

function hydrateInvoice(state, invoice) { return { ...invoice, client: state.clients.find((item) => item.id === Number(invoice.clientId)), payment: state.payments.find((item) => item.id === Number(invoice.paymentId)) }; }
function hydrateUser(state, user) { const role = state.roles.find((item) => item.id === Number(user.roleId) || item.name === user.role); return { ...user, role: role ? { id: role.id, name: role.name } : { name: user.role }, attendanceStatus: state.employees.find((item) => item.id === user.id)?.attendanceStatus || "FUERA_DE_TURNO" }; }
function hydrateRole(role) { return { ...role, permissions: (role.permissions || []).map((item) => ({ ...item, permissionId: item.id })) }; }
function hydrateProduct(product) { const categoryId = Number(product.categoryId || (product.area === "BARTENDER" ? 2 : 1)); const stock = Number(product.stock || 0); const minStock = Number(product.minStock || 0); return { ...product, categoryId, category: { id: categoryId, name: categoryId === 2 ? "Bebidas" : "Alimentos" }, stockStatus: stock <= 0 ? "SIN_STOCK" : stock <= minStock ? "STOCK_BAJO" : "OK" }; }
function hydrateMenuItem(state, item) { return { ...item, ingredients: (item.recipe || []).map((line) => { const product = state.inventory.find((row) => row.id === line.inventoryId); return { inventoryId: line.inventoryId, name: product?.name || "Insumo", quantity: line.quantity, unit: product?.unit || "unidad", available: product ? Number(product.stock) - Number(product.reserved || 0) >= Number(line.quantity) : false }; }), available: (item.recipe || []).every((line) => { const product = state.inventory.find((row) => row.id === line.inventoryId); return product && Number(product.stock) - Number(product.reserved || 0) >= Number(line.quantity); }) }; }
function hydrateTask(state, task) { return { ...task, room: state.rooms.find((item) => item.id === Number(task.roomId)) || task.room, evidences: task.evidences || [], operationalReports: task.operationalReports || [] }; }
function hydrateParkingEntry(state, entry) { return { ...entry, client: state.clients.find((item) => item.id === Number(entry.clientId)) || entry.client || null }; }

function taskStatus(status) {
  return async (req, res, next) => {
    try { const result = await mutateState((state) => { const task = state.tasks.find((item) => item.id === Number(req.params.id)); if (!task) throw httpError(404, "Tarea no encontrada"); task.status = status; const sourceRequest = state.requests.find((item) => item.id === Number(task.requestId)); if (status === "EN_LIMPIEZA") { task.startedAt = now(); if (sourceRequest) sourceRequest.status = "EN_REVISION"; } if (status === "FINALIZADA") { task.finishedAt = now(); if (sourceRequest) { sourceRequest.status = "RESUELTO"; sourceRequest.resolvedAt = now(); } const room = state.rooms.find((item) => item.id === task.roomId); if (room && !task.requestId) room.status = "LIBRE"; } audit(state, "LIMPIEZA", status, task.code, req.user.id); return hydrateTask(state, task); }); res.json(result); } catch (error) { next(error); }
  };
}

function createReport(state, payload) {
  const id = nextId(state, "request");
  const requiresMaintenance = Boolean(payload.requiresMaintenance || ["MANTENIMIENTO", "DANO_EQUIPO", "DANO_INFRAESTRUCTURA"].includes(payload.type));
  const item = { id, code: code("SOL", id), clientId: payload.clientId ? Number(payload.clientId) : null, type: payload.type || "INCIDENCIA", area: payload.area || "OPERACIONES", productId: payload.productId ? Number(payload.productId) : null, location: payload.location || "", description: payload.description || "", priority: payload.priority || "MEDIA", status: requiresMaintenance ? "ABIERTO" : "PENDIENTE", requiresMaintenance, evidences: payload.files || [], createdAt: now() };
  state.requests.unshift(item); audit(state, "REPORTES", "CREAR", item.code, null); return item;
}

function experienceCatalog(state) {
  return {
    plans: {
      HOSPEDAJE: [{ code: "FLEX", name: "Flexible", description: "Cambios hasta 24 horas antes", multiplier: 1 }, { code: "DESAYUNO", name: "Descanso con desayuno", description: "Desayuno incluido para cada huésped", multiplier: 1, perPerson: 24 }],
      PISCINA: [{ code: "ADULTO", name: "Pase adulto", price: 55 }, { code: "NINO", name: "Pase niño", price: 30 }, { code: "FAMILIAR", name: "Pase familiar", description: "2 adultos y 2 niños", price: 150 }],
      MIRADOR: [{ code: "ACCESO", name: "Solo acceso", price: 45 }, { code: "ATARDECER", name: "Atardecer y bebida", price: 65 }, { code: "CENA", name: "Mesa con consumo", description: "Incluye crédito de S/ 40 por persona", price: 85 }]
    },
    extrasByService: {
      HOSPEDAJE: [{ id: "EARLY", name: "Ingreso temprano", price: 45 }, { id: "LATE", name: "Salida tardía", price: 50 }, { id: "TOALLA", name: "Toalla adicional", price: 8 }],
      PISCINA: [{ id: "TOALLA", name: "Toalla premium", price: 8 }, { id: "CAMASTRO", name: "Camastro reservado", price: 20 }, { id: "CABANA", name: "Cabaña familiar", price: 70 }],
      MIRADOR: [{ id: "VENTANA", name: "Mesa junto a la vista", price: 20 }, { id: "DECORACION", name: "Detalle de celebración", price: 45 }]
    },
    eventLayouts: [{ code: "BANQUETE", name: "Banquete", description: "Mesas redondas y pista central" }, { code: "COCTEL", name: "Cóctel", description: "Mesas altas y circulación libre" }, { code: "AUDITORIO", name: "Auditorio", description: "Sillas orientadas al escenario" }, { code: "IMPERIAL", name: "Mesa imperial", description: "Celebración privada y cercana" }],
    eventEquipment: [{ id: "SONIDO", name: "Sonido y micrófonos", price: 350 }, { id: "PROYECTOR", name: "Proyector y pantalla", price: 180 }, { id: "DECORACION", name: "Decoración temática", price: 500 }, { id: "DJ", name: "DJ por 4 horas", price: 650 }],
    restaurantMenu: state.menuItems.filter((item) => item.area === "RESTAURANTE" && item.active).map((item) => hydrateMenuItem(state, item))
  };
}

function eventSpaces() { return [{ id: 1, name: "Terraza", capacity: 80, basePrice: 900, description: "Exterior techado, jardín y pista de baile", amenities: ["Bar", "Pista", "Baños cercanos"] }, { id: 2, name: "Mirador", capacity: 40, basePrice: 650, description: "Vista panorámica para reuniones íntimas", amenities: ["Vista", "Bar", "Iluminación cálida"] }, { id: 3, name: "Salón Amazónico", capacity: 120, basePrice: 1400, description: "Salón climatizado para celebraciones grandes", amenities: ["Escenario", "Aire acondicionado", "Acceso de proveedores"] }]; }

function createScheduledOrders(state, booking, clientId) {
  const items = (booking.preorderItems || []).map((entry) => { const menu = state.menuItems.find((item) => item.id === Number(entry.menuItemId)); if (!menu) return null; return { menuItemId: menu.id, name: menu.name, quantity: Number(entry.quantity || 1), price: menu.price, recipe: menu.recipe }; }).filter(Boolean);
  if (!items.length) return [];
  reserveIngredients(state, items);
  const id = nextId(state, "order"); const area = "RESTAURANTE";
  state.orders.push({ id, code: code("PED", id), bookingId: booking.id, clientId, area, roomId: booking.roomId || null, items, total: round(items.reduce((sum, item) => sum + item.price * item.quantity, 0)), status: "PENDIENTE", estimatedMinutes: Math.max(...items.map((item) => state.menuItems.find((menu) => menu.id === item.menuItemId)?.prepMinutes || 0)), scheduledFor: `${booking.date}T${booking.slot}:00`, notes: `Preorden programada de ${booking.serviceCode}`, createdAt: now(), updatedAt: now() });
  return [id];
}
function createEventCateringOrder(state, event) {
  if (!event.catering?.length || event.orderIds?.length) return event.orderIds || [];
  const startsAt = String(event.startsAt || "");
  const scheduled = { id: `event-${event.id}`, serviceCode: "EVENTOS", date: startsAt.slice(0, 10), slot: startsAt.slice(11, 16) || "18:00", roomId: null, preorderItems: event.catering };
  event.orderIds = createScheduledOrders(state, scheduled, event.clientId);
  return event.orderIds;
}
function createEvent(state, payload, userId) {
  const client = state.clients.find((item) => item.id === Number(payload.clientId));
  const space = eventSpaces().find((item) => item.id === Number(payload.spaceId));
  if (!client || !space) throw httpError(400, "Cliente o espacio no valido");
  if (Number(payload.guests) > space.capacity) throw httpError(409, `El aforo maximo es ${space.capacity}`);
  if (state.events.some((item) => item.spaceId === space.id && !["CANCELADO", "COTIZACION"].includes(item.status) && overlaps(payload.startsAt, payload.endsAt, item.startsAt, item.endsAt))) throw httpError(409, "El espacio ya esta reservado en ese horario");
  const id = nextId(state, "event"); const price = Number(payload.price || 0); const advance = Number(payload.advance || 0);
  const item = { id, code: code("EVT", id), ...payload, clientId: client.id, client, spaceId: space.id, space, guests: Number(payload.guests), price, advance, balance: round(price - advance), status: payload.status || "COTIZACION", createdAt: now() };
  state.events.push(item);
  if (advance > 0) state.payments.push({ id: nextId(state, "payment"), eventId: id, clientId: client.id, amount: advance, method: "EFECTIVO", concept: `Adelanto evento ${item.name}`, area: "EVENTOS", status: "APROBADO", createdAt: now() });
  audit(state, "EVENTOS", "CREAR", item.code, userId); return item;
}

function registerPayment(state, payload, userId) {
  const amount = Number(payload.amount || 0); if (amount <= 0) throw httpError(400, "El monto debe ser mayor a cero");
  const reservation = state.reservations.find((item) => item.id === Number(payload.reservationId));
  const booking = state.bookings.find((item) => item.id === Number(payload.bookingId || payload.reservationId));
  const event = state.events.find((item) => item.id === Number(payload.eventId));
  const stay = state.stays.find((item) => item.id === Number(payload.stayId));
  const clientId = Number(payload.clientId || booking?.clientId || reservation?.clientId || event?.clientId || stay?.clientId);
  const item = { id: nextId(state, "payment"), ...payload, clientId, reservationId: reservation?.id || null, bookingId: booking?.id || null, eventId: event?.id || null, stayId: stay?.id || null, amount, method: payload.method || "EFECTIVO", status: "APROBADO", createdAt: now() };
  state.payments.push(item);
  if (reservation) { reservation.advance = round(Number(reservation.advance || 0) + amount); reservation.balance = Math.max(0, round(Number(reservation.totalPrice) - reservation.advance)); reservation.paymentStatus = reservation.balance ? "PARCIAL" : "PAGADO"; const booking = state.bookings.find((row) => row.id === reservation.id); if (booking) { booking.paid = reservation.advance; booking.balance = reservation.balance; booking.paymentStatus = reservation.paymentStatus; } }
  if (booking && !reservation) { booking.paid = Math.min(booking.total, round(Number(booking.paid || 0) + amount)); booking.balance = Math.max(0, round(Number(booking.total) - booking.paid)); booking.paymentStatus = booking.balance ? "PARCIAL" : "PAGADO"; booking.status = booking.balance ? "PENDIENTE_PAGO" : "CONFIRMADA"; if (!booking.balance) { state.entitlements.filter((entry) => entry.bookingId === booking.id).forEach((entry) => { entry.status = "ACTIVO"; }); if (booking.preorderItems?.length && !booking.orderIds?.length) booking.orderIds = createScheduledOrders(state, booking, booking.clientId); } }
  if (event) { event.advance = round(Number(event.advance || 0) + amount); event.balance = Math.max(0, round(Number(event.price) - event.advance)); if (!event.balance) { event.status = "CONFIRMADO"; createEventCateringOrder(state, event); } }
  audit(state, "PAGOS", "REGISTRAR", `${payload.concept || "Pago"} S/ ${amount}`, userId); return hydratePayment(state, item);
}

function saveUser(state, id, payload, actorId) {
  const role = state.roles.find((item) => item.id === Number(payload.roleId)); if (!role) throw httpError(400, "Rol no valido");
  if (state.users.some((item) => item.id !== id && item.email.toLowerCase() === String(payload.email).toLowerCase())) throw httpError(409, "El correo ya esta registrado");
  let user = id ? state.users.find((item) => item.id === id) : null;
  if (id && !user) throw httpError(404, "Usuario no encontrado");
  if (!user) { const nextUserId = Math.max(0, ...state.users.map((item) => item.id)) + 1; user = { id: nextUserId }; state.users.push(user); }
  Object.assign(user, payload, { roleId: role.id, role: role.name, permissions: role.permissions.map((item) => item.code), status: payload.status || user.status || "ACTIVO", username: payload.username || payload.email, updatedAt: now() });
  let employee = state.employees.find((item) => item.id === user.id); if (!employee) { employee = { id: user.id, dailyRate: Number(payload.dailyRate || 60), attendanceStatus: "FUERA_DE_TURNO" }; state.employees.push(employee); }
  Object.assign(employee, user, { baseRole: role.name, dailyRate: Number(payload.dailyRate || employee.dailyRate || 60) });
  audit(state, "USUARIOS", id ? "EDITAR" : "CREAR", user.email, actorId); return hydrateUser(state, user);
}

await initializeDatabase();
httpServer.listen(port, "0.0.0.0", () => console.log(`Hotel Park Plaza API + tiempo real running on http://0.0.0.0:${port}`));
