import { useEffect, useRef, useState } from "react";
import { CheckCircle2, QrCode, ScanLine, ShieldAlert, Users } from "lucide-react";
import { api } from "../../services/api";
import { PageHeader, Button, Input, Select } from "../../components/ui";

export function AccessControlPage() {
  const [code, setCode] = useState("");
  const [serviceCode, setServiceCode] = useState("PISCINA");
  const [people, setPeople] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  useEffect(() => () => stopCamera(), []);

  async function startCamera() {
    if (!("BarcodeDetector" in window)) return setError("Este navegador no admite lectura QR automática. Usa Chrome/Edge o pega el código manualmente.");
    try {
      setError("");
      streamRef.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      videoRef.current.srcObject = streamRef.current;
      await videoRef.current.play();
      setCameraActive(true);
      scanFrame();
    } catch { setError("No fue posible abrir la cámara. Revisa el permiso del navegador."); }
  }

  async function scanFrame() {
    if (!streamRef.current || !videoRef.current) return;
    try {
      const detector = new BarcodeDetector({ formats: ["qr_code"] });
      const values = await detector.detect(videoRef.current);
      if (values[0]?.rawValue) { setCode(values[0].rawValue); stopCamera(); return; }
    } catch {}
    requestAnimationFrame(scanFrame);
  }

  function stopCamera() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCameraActive(false);
  }

  async function validate(event) {
    event.preventDefault(); setBusy(true); setError(""); setResult(null);
    try { setResult(await api("/access/validate", { method: "POST", body: { code: code.trim(), serviceCode, people: Number(people) } })); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <div className="space-y-5">
    <PageHeader eyebrow="Operación" title="Validar pase QR" description="Un único QR reúne todos los servicios pagados. Cada acceso se consume de manera independiente." />
    <section className="grid gap-5 xl:grid-cols-[1fr_0.9fr]">
      <form className="rounded-card border border-park-border bg-white p-6 shadow-card" onSubmit={validate}>
        <div className="relative mb-5 grid h-64 place-items-center overflow-hidden rounded-card border border-dashed border-park-green/40 bg-park-green-soft">
          <video className={`absolute inset-0 h-full w-full object-cover ${cameraActive ? "block" : "hidden"}`} muted playsInline ref={videoRef}/>
          {!cameraActive ? <div className="relative text-center text-park-green"><ScanLine className="mx-auto mb-3" size={52}/><strong className="block">Escáner QR</strong><span className="block text-sm">Usa la cámara o pega el código del pase.</span><Button className="mt-3" type="button" onClick={startCamera}>Abrir cámara</Button></div> : <Button className="absolute bottom-3 right-3" type="button" variant="secondary" onClick={stopCamera}>Cerrar cámara</Button>}
        </div>
        <Input label="Código o contenido del QR" value={code} onChange={(event) => setCode(event.target.value)} placeholder="PP-ABC123" required />
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Select label="Punto de acceso" value={serviceCode} onChange={(event) => setServiceCode(event.target.value)}><option value="PISCINA">Piscina</option><option value="MIRADOR">Mirador</option><option value="HOSPEDAJE">Hospedaje</option><option value="EVENTOS">Eventos</option></Select>
          <Input label="Personas que ingresan" min="1" type="number" value={people} onChange={(event) => setPeople(event.target.value)} required />
        </div>
        <Button className="mt-5 w-full" icon={QrCode} loading={busy} type="submit">Validar e ingresar grupo</Button>
      </form>
      <section>
        {!result && !error ? <State icon={QrCode} title="Esperando un pase" text="El resultado mostrará titular, servicio, horario y cantidad autorizada." /> : null}
        {error ? <State danger icon={ShieldAlert} title="Acceso rechazado" text={error} /> : null}
        {result ? <article className="rounded-card border border-emerald-200 bg-emerald-50 p-6 shadow-card">
          <CheckCircle2 className="text-park-green" size={44}/><p className="mt-4 text-xs font-black uppercase tracking-wide text-park-green">Acceso autorizado</p><h2 className="mt-1 font-display text-2xl font-semibold text-park-dark">{result.client.firstName} {result.client.lastName}</h2><p className="text-sm text-park-muted">Documento {result.client.documentNumber}</p>
          <dl className="mt-5 grid gap-3 sm:grid-cols-2"><Detail label="Servicio" value={result.entitlement.serviceCode}/><Detail label="Personas" value={result.entitlement.people}/><Detail label="Fecha" value={result.entitlement.date}/><Detail label="Horario" value={result.entitlement.slot}/></dl>
          <div className="mt-5 flex items-center gap-3 rounded-card bg-white p-4 text-park-green"><Users/><strong>Ingreso grupal registrado. Este servicio ya no puede reutilizarse.</strong></div>
        </article> : null}
      </section>
    </section>
  </div>;
}

function State({ icon: Icon, title, text, danger }) { return <div className={`grid min-h-80 place-items-center rounded-card border p-7 text-center ${danger ? "border-red-200 bg-red-50 text-park-danger" : "border-park-border bg-white text-park-muted"}`}><div><Icon className="mx-auto mb-4" size={48}/><h2 className="font-sans text-xl font-black">{title}</h2><p className="mt-2 max-w-sm">{text}</p></div></div>; }
function Detail({ label, value }) { return <div className="rounded-card bg-white p-3"><dt className="text-xs font-black uppercase text-park-muted">{label}</dt><dd className="mt-1 font-black text-park-dark">{value}</dd></div>; }
