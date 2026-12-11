// Abre o app num navegador sem internet (APIs simuladas) e confere os fluxos principais.
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import * as M from "./mock-apis.mjs";
import zlib from "node:zlib";
globalThis.__zlib = zlib;

// Serve o build de produção (dist/) no mesmo caminho do GitHub Pages.
const root = fileURLToPath(new URL("..", import.meta.url));
const server = spawn(process.execPath, [root + "node_modules/vite/bin/vite.js", "preview", "--port", "4179", "--strictPort"], { cwd: root, env: { ...process.env, VITE_BASE_PATH: "/pedal-clima/" }, stdio: "ignore" });
let stopping = false;
server.on("exit", c => { if (c && !stopping) { console.error("vite preview saiu com código " + c); process.exit(1); } });
for (let i = 0; ; i++) {
  try { if ((await fetch("http://localhost:4179/pedal-clima/")).ok) break; } catch { /* ainda subindo */ }
  if (i > 60) throw new Error("vite preview não respondeu");
  await new Promise(r => setTimeout(r, 300));
}
const APP = "http://localhost:4179/pedal-clima/";
process.on("exit", () => { stopping = true; server.kill(); });
process.on("uncaughtException", e => { console.error(e); stopping = true; server.kill(); process.exit(1); });

const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
// serviceWorkers: "block" para as respostas simuladas valerem (o SW é testado à parte, no build)
const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, hasTouch: true, isMobile: true, serviceWorkers: "block",
  geolocation: { latitude: -15.8762, longitude: -48.0925 }, permissions: ["geolocation"] });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", e => errors.push(e.message));
const cspErrors = [];
page.on("console", m => { if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) cspErrors.push(m.text()); });
let offline = false, radarRain = false, lastHours = 0;
await page.route("**/*", r => {
  const u = r.request().url();
  if (u.startsWith(APP)) return r.continue();
  if (offline) return r.abort();
  if (u.includes("routed-")) return r.fulfill({ json: M.routeJson(u) });
  if (u.includes("brouter.de")) return r.fulfill({ json: M.brouterJson(u) });
  if (u.includes("/v1/elevation")) return r.fulfill({ json: M.elevationJson(u) });
  if (u.includes("air-quality-api")) return r.fulfill({ json: M.airJson });
  if (u.includes("overpass-api")) return r.fulfill({ json: M.overpassJson });
  if (u.includes("open-meteo")) { const h = new URL(u).searchParams.get("forecast_hours"); if (h) lastHours = +h; return r.fulfill({ json: M.weatherJson(u) }); }
  if (u.includes("photon.komoot.io/api")) return r.fulfill({ json: M.photonJson });
  if (u.includes("nominatim.openstreetmap.org") && u.includes("travado")) return; // nunca responde (rede ruim)
  if (u.includes("nominatim.openstreetmap.org")) return r.fulfill({ json: M.nominatimJson });
  if (u.includes("viacep.com.br")) return r.fulfill({ json: M.viacepJson });
  if (u.includes("photon.komoot.io/reverse")) return r.fulfill({ json: M.reverseJson });
  if (u.includes("inmet")) return r.fulfill({ json: M.inmetJson });
  if (u.includes("weather-maps.json")) { const j = M.radarJson(); if (radarRain) j.radar.past.forEach(f => { f.path += "r"; }); return r.fulfill({ json: j }); } // imagem nova = endereço novo, como no radar de verdade
  if (u.includes("tilecache.rainviewer.com")) return r.fulfill({ status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: radarRain ? M.rainTile() : M.emptyTile });
  return r.fulfill({ status: 204, body: "" });
});

// cópias de rota de versões anteriores (sem limite) são apagadas ao abrir; os dados do usuário ficam
await page.goto(APP);
await page.evaluate(() => { localStorage.setItem("routes4:bike:velha", "x".repeat(1000)); localStorage.setItem("elev1:velha", "[]"); });
await page.reload();
await page.waitForTimeout(1200);
assert.ok(await page.evaluate(() => !localStorage.getItem("routes4:bike:velha") && !localStorage.getItem("elev1:velha")), "cópias antigas apagadas ao abrir");

// primeira visita pelo navegador: a página de apresentação vem antes do app
assert.match(await page.textContent(".landing h1"), /Saiba onde vai chover/);
assert.match(await page.textContent("#termos"), /pessoal, gratuito e sem fins comerciais.*APIs públicas de uso gratuito/s);
assert.match(await page.textContent("#creditos"), /Open-Meteo.*OpenStreetMap.*RainViewer.*INMET.*GitHub Pages/s);
assert.match(await page.textContent("#privacidade"), /Sem conta.*LGPD.*art\. 18/s);
await page.click("#termos summary"); await page.waitForTimeout(200);
assert.ok(await page.evaluate(() => document.querySelector("#termos details").open), "os termos completos abrem ao tocar");
assert.ok(!(await page.evaluate(() => document.getElementById("welcome")?.open)), "as boas-vindas esperam a apresentação");
await page.click("#landing-start"); await page.waitForTimeout(500);
assert.ok(await page.locator(".landing").count() === 0, "Começar fecha a apresentação");

// primeira abertura: boas-vindas com casa e trabalho
assert.ok(await page.evaluate(() => document.getElementById("welcome").open), "boas-vindas deve abrir na primeira vez");
await page.fill("#wl-home", "lugar"); await page.waitForTimeout(500); await page.keyboard.press("Enter");
await page.click("#wl-next");
await page.fill("#wl-work", "lugar"); await page.waitForTimeout(500); await page.keyboard.press("Enter");
await page.click("#wl-next"); await page.click("#wl-next");
await page.waitForTimeout(800);
assert.ok(!(await page.evaluate(() => document.getElementById("welcome")?.open)), "boas-vindas deve fechar ao concluir");
await page.waitForTimeout(800);
assert.match(await page.textContent("#wx-chip"), /\d+°/, "o clima de onde você está aparece numa etiqueta sobre o mapa");
// dicas de uso: uma de cada vez, uma vez só (puxar a gaveta, depois segurar no mapa)
await page.waitForSelector("#hint", { timeout: 4000 });
assert.match(await page.textContent("#hint"), /Puxe a gaveta/);
await page.click("#hint-ok"); await page.waitForTimeout(1900);
assert.match(await page.textContent("#hint"), /Segure o dedo no mapa/, "a próxima dica aparece depois de fechar a anterior");
await page.click("#hint-ok"); await page.waitForTimeout(300);
assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("pedalclima.v1")).hintsSeen), ["sheet", "map-hold"], "as dicas vistas ficam salvas");
assert.ok(await page.waitForFunction(() => { const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sheet")) || 0; return v > 0 && v < innerHeight * 0.42; }, null, { timeout: 4000 }).then(() => true, () => false), "na tela inicial, a gaveta baixa deixa o mapa com a maior parte da tela");

// busca: seus lugares aparecem na hora; Photon e Nominatim juntos, com a distância; CEP acha a rua
await page.fill("#where", "casa"); await page.waitForTimeout(150);
assert.match(await page.textContent(".sugg li[data-kind]"), /Casa/, "Casa aparece na hora, antes da internet");
await page.waitForTimeout(700);
const sugg = await page.textContent(".sugg");
assert.ok(/Lugar Teste/.test(sugg) && /Lugar Nominatim/.test(sugg) && /Parada EPTG/.test(sugg), "resultados das três fontes juntos: " + sugg);
assert.ok(await page.locator(".sugg .dist").count() >= 1, "mostra a distância de você");
await page.fill("#where", "72000-000"); await page.waitForTimeout(900);
assert.match(await page.textContent(".sugg"), /Rua 9.*CEP 72000-000/s);
// um buscador travado não pode deixar a busca "carregando para sempre": o outro aparece na hora e o aviso para
await page.fill("#where", "mercado travado"); await page.waitForTimeout(1200);
assert.match(await page.textContent(".sugg"), /Lugar Teste/, "o resultado do Photon aparece sem esperar o Nominatim travado");
await page.waitForTimeout(6500);
assert.equal(await page.locator(".sugg .busy").count(), 0, "o Procurando… para depois do tempo máximo");
// apagar o texto no meio da busca não deixa o Procurando… preso
await page.fill("#where", "lugar"); await page.waitForTimeout(100); await page.fill("#where", "ca"); await page.waitForTimeout(800);
assert.equal(await page.locator(".sugg .busy").count(), 0, "texto curto cancela a busca");
// estrela no resultado da busca: salva na hora em Meus lugares
await page.fill("#where", "lugar"); await page.waitForTimeout(900);
await page.click(".sugg li[data-kind='search'] .star"); await page.waitForTimeout(300);
assert.match(await page.textContent(".undo, .toast"), /Salvo em Meus lugares/);
assert.ok(await page.locator(".sugg .star.on").count() === 1, "a estrela fica marcada");
await page.fill("#where", ""); await page.keyboard.press("Escape"); await page.waitForTimeout(200);

// Meus lugares: adicionar com tipo (adivinhado pelo nome), agrupar por tipo e trocar o tipo
await page.click("#open-places"); await page.waitForTimeout(300);
await page.fill("#pl-search", "lugar"); await page.waitForTimeout(900); await page.keyboard.press("Enter"); await page.waitForTimeout(200);
await page.fill("#pl-name", "Academia do bairro");
assert.equal(await page.getAttribute("#pl-kind-academia", "aria-checked"), "true", "o tipo é adivinhado pelo nome");
await page.click("#pl-save"); await page.waitForTimeout(300);
// o ponto da busca é o mesmo da Casa: avisa antes de criar um atalho repetido; o segundo toque salva mesmo assim
if (await page.locator("#pl-dup").count()) {
  assert.match(await page.textContent("#pl-dup"), /sua Casa/);
  assert.match(await page.textContent("#pl-save"), /Salvar mesmo assim/);
  await page.click("#pl-save"); await page.waitForTimeout(300);
}
assert.match(await page.textContent("#pl-msg"), /Academia do bairro.*Academia/);
const groupNames = g => page.evaluate(sel => [...document.querySelectorAll(`.pl-group[aria-label='${sel}'] .pname input`)].map(i => i.value).join("|"), g);
assert.match(await groupNames("Academia"), /Academia do bairro/);
await page.click('[aria-label="Trocar o tipo de Academia do bairro"]'); await page.waitForTimeout(150);
await page.evaluate(() => [...document.querySelectorAll(".pl-list .kind")].find(b => b.textContent.includes("Família")).click()); await page.waitForTimeout(200);
assert.match(await groupNames("Família"), /Academia do bairro/);
await page.evaluate(() => [...document.querySelectorAll("#places .dlg-foot .btn")][0].click()); await page.waitForTimeout(300);
assert.ok(await page.locator(".sc[data-kind]").count() >= 1, "o lugar vira atalho com o ícone do tipo");
// marcar no mapa direto em Meus lugares, com vista de satélite: o nome da rua do ponto vem sozinho
await page.click("#open-places"); await page.waitForTimeout(300);
await page.click("#pl-mark"); await page.waitForTimeout(400);
assert.match(await page.textContent("#pl-precise"), /Satélite/);
await page.click("#mm-sat"); await page.waitForTimeout(200);
assert.equal(await page.getAttribute("#mm-sat", "aria-pressed"), "true");
const mm = await page.locator(".minimap").boundingBox();
await page.mouse.click(mm.x + mm.width * 0.3, mm.y + mm.height * 0.6); await page.waitForTimeout(600);
assert.match(await page.textContent(".pl-picked"), /Rua 9/, "o endereço do ponto marcado aparece");
await page.fill("#pl-name", "Mercado do bairro"); await page.click("#pl-save"); await page.waitForTimeout(300);
assert.match(await page.textContent("#pl-msg"), /Mercado do bairro.*Mercado/);
await page.evaluate(() => [...document.querySelectorAll("#places .dlg-foot .btn")][0].click()); await page.waitForTimeout(300);
// com lugares salvos e sem backup: lembrete mensal; "Fazer backup" baixa o arquivo e o lembrete some
assert.match(await page.textContent("#backup-banner"), /só neste celular.*ainda não fez um backup/s);
{
  const [bk] = await Promise.all([page.waitForEvent("download"), page.click("#backup-now")]);
  assert.match(bk.suggestedFilename(), /^pedagua-backup-/);
  await page.waitForTimeout(300);
  assert.ok(await page.locator("#backup-banner").count() === 0, "depois do backup, o lembrete some por 30 dias");
}
// Casa e Trabalho também em Meus lugares: acertar o ponto do Trabalho com o mapinha
await page.evaluate(() => document.querySelector('.appbar [aria-label^="Meus lugares"]').click()); await page.waitForTimeout(400);
{
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem("pedalclima.v1")).work);
  await page.evaluate(() => document.getElementById("pl-move-work").click()); await page.waitForTimeout(500);
  await page.locator(".pl-edit .minimap").scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
  const mm = await page.locator(".pl-edit .minimap").boundingBox();
  await page.mouse.click(mm.x + mm.width * 0.8, mm.y + mm.height * 0.25); await page.waitForTimeout(200);
  await page.evaluate(() => document.getElementById("pl-edit-save").click()); await page.waitForTimeout(600);
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem("pedalclima.v1")).work);
  assert.ok(Math.abs(after[0] - before[0]) + Math.abs(after[1] - before[1]) > 1e-5, "o Trabalho muda para o ponto escolhido no mapinha");
  assert.match(await page.textContent("#pl-msg"), /Trabalho atualizado/);
  // salvar um lugar chamado "Trabalho" oferece mudar o Trabalho, em vez de só barrar
  await page.evaluate(() => document.getElementById("pl-mark").click()); await page.waitForTimeout(400);
  await page.fill("#pl-name", "Trabalho"); await page.evaluate(() => document.getElementById("pl-save").click()); await page.waitForTimeout(300);
  assert.match(await page.textContent("#pl-dup-move"), /Mudar o Trabalho para este ponto/);
  await page.evaluate(() => document.getElementById("pl-dup-move").click()); await page.waitForTimeout(500);
  assert.match(await page.textContent("#pl-msg"), /Trabalho agora fica neste ponto/);
  // devolve o Trabalho ao ponto de antes (buscando o endereço no editor), para os testes seguintes
  await page.evaluate(() => document.getElementById("pl-move-work").click()); await page.waitForTimeout(400);
  await page.locator("#pl-edit-search").scrollIntoViewIfNeeded();
  await page.fill("#pl-edit-search", "lugar"); await page.waitForTimeout(900); await page.keyboard.press("Enter"); await page.waitForTimeout(300);
  await page.evaluate(() => document.getElementById("pl-edit-save").click()); await page.waitForTimeout(600);
  const back = await page.evaluate(() => JSON.parse(localStorage.getItem("pedalclima.v1")).work);
  assert.ok(Math.abs(back[0] - before[0]) + Math.abs(back[1] - before[1]) < 1e-4, "buscar um endereço no editor leva o ponto até ele");
  await page.evaluate(() => [...document.querySelectorAll("#places .dlg-foot .btn")][0].click()); await page.waitForTimeout(300);
}

// colar na busca o que o Google Maps compartilha (nome, endereço, link): abre o trajeto até o lugar
await page.evaluate(() => { const i = document.getElementById("where"); i.focus(); const dt = new DataTransfer(); dt.setData("text/plain", "Mercado do Teste\nRua 9, 12 - Bairro Z, Cidade - UF, 72000-000\nhttps://maps.app.goo.gl/abc"); i.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); });
await page.waitForTimeout(1600);
assert.match(await page.textContent(".triphead"), /Mercado do Teste/, "o lugar colado vira o destino com o nome do Google");
await page.evaluate(() => document.querySelector('[aria-label="Fechar trajeto"]').click()); await page.waitForTimeout(500);
// só o link curto do Google: explica o que copiar em vez de fingir que entendeu
await page.evaluate(() => { const i = document.getElementById("where"); i.focus(); const dt = new DataTransfer(); dt.setData("text/plain", "https://maps.app.goo.gl/AbC123"); i.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); });
await page.waitForTimeout(300);
assert.match(await page.textContent(".sugg"), /link curto.*código do lugar/s);
// Plus Code do Google (curto, com a cidade): posição exata, sem internet
await page.fill("#where", "5WF5+C8 Cidade, UF"); await page.waitForTimeout(800);
assert.match(await page.textContent(".triphead"), /Trocar destino|Você/, "o código vira destino");
const dest = await page.evaluate(() => JSON.parse(localStorage.getItem("pedalclima.v1")).recent[0]);
assert.ok(dest && Math.abs(dest.lat - -15.8264) < 0.001 && Math.abs(dest.lon - -48.0917) < 0.001, "posição exata do Plus Code: " + JSON.stringify(dest));
await page.evaluate(() => document.querySelector('[aria-label="Fechar trajeto"]').click()); await page.waitForTimeout(500);

// atualizar: a rodinha gira enquanto atualiza e depois aparece "atualizado agora"
await page.click("#refresh"); await page.waitForTimeout(150);
assert.ok(await page.evaluate(() => document.getElementById("refresh").classList.contains("spin")), "a rodinha gira ao atualizar");
assert.match(await page.textContent("#updated"), /atualizando/);
await page.waitForTimeout(1500);
assert.ok(!(await page.evaluate(() => document.getElementById("refresh").classList.contains("spin"))), "para de girar ao terminar");
assert.match(await page.textContent("#updated"), /atualizado agora/);
await page.waitForTimeout(3300);
assert.match(await page.textContent("#updated"), /\d{2}\/\d{2} \d{2}:\d{2}/, "a barra do topo mostra a data e a hora da previsão");
assert.match(await page.textContent("#app-version"), /Pedágua \d+\.\d+\.\d+ · publicado em \d{2}\/\d{2}\/\d{4}/, "o rodapé mostra a versão e a data de publicação");

// tela inicial: você no mapa e o clima onde você está
assert.ok(await page.locator(".me-dot").count() === 1, "deve mostrar o ponto azul da sua posição");
assert.match(await page.textContent("#v-title"), /Seco por aqui|Chuva|aqui agora/);
assert.match(await page.textContent(".local-where"), /Onde você está/);
assert.match(await page.textContent(".local-meta"), /24% umidade.*ar bom/s);
assert.match(await page.textContent(".comfort"), /Umidade em 24%/);

// passar o mouse num botão de ícone mostra o que ele faz
await page.hover("#open-history"); await page.waitForTimeout(600);
assert.match(await page.textContent(".tip"), /Seus pedais/);
await page.mouse.move(200, 400); await page.waitForTimeout(200);
assert.ok(await page.locator(".tip").count() === 0, "a dica some ao tirar o mouse");

// radar sem chuva na área: o canto do mapa avisa, para o ▶ não parecer quebrado
await page.waitForTimeout(1200);
assert.match(await page.textContent("#radar-time"), /sem chuva por perto/);
// radar: no dia a dia só o quadro mais recente (poupa o limite de pedidos do RainViewer); a última hora só ao tocar ▶
const radarPanes = () => page.evaluate(() => [...document.querySelectorAll(".leaflet-radar-pane .leaflet-layer")].map(l => +getComputedStyle(l).opacity));
assert.deepEqual(await radarPanes(), [0.65], "sem animação, só a imagem mais recente é carregada");
const t0 = await page.textContent("#radar-time");
await page.evaluate(() => document.getElementById("radar-play").click()); await page.waitForTimeout(2300);
assert.match(await page.textContent("#radar-time"), /▶ radar/);
assert.notEqual(await page.textContent("#radar-time"), t0, "a animação muda o horário do radar");
const op = await radarPanes();
assert.ok(op.length > 1 && op.filter(o => o > 0).length === 1, "tocando ▶, os quadros da última hora ficam carregados e só um aparece: " + op);
await page.evaluate(() => document.getElementById("radar-play").click()); await page.waitForTimeout(300);
assert.deepEqual(await radarPanes(), [0.65], "ao parar, volta a só a imagem mais recente");

// no celular: segurar o dedo num botão mostra a dica e não aciona o botão
await page.evaluate(() => { const b = document.getElementById("open-history"), r = b.getBoundingClientRect(); b.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", clientX: r.x + 5, clientY: r.y + 5 })); });
await page.waitForTimeout(700);
assert.match(await page.textContent(".tip"), /Seus pedais/, "segurar o dedo mostra a dica");
await page.evaluate(() => { const b = document.getElementById("open-history"); b.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" })); b.click(); });
await page.waitForTimeout(300);
assert.ok(!(await page.evaluate(() => document.getElementById("history")?.open)), "o toque longo não abre o histórico");
await page.waitForTimeout(2600);

// "Sobre e privacidade" no rodapé reabre a apresentação, agora com "Voltar ao app"
await page.evaluate(() => document.getElementById("open-about").click()); await page.waitForTimeout(400);
assert.match(await page.textContent("#landing-start"), /Voltar ao app/);
await page.click("#landing-start"); await page.waitForTimeout(300);

// backup: exporta um arquivo e importa de volta (com confirmação)
await page.click("#open-settings"); await page.waitForTimeout(300);
const [dl] = await Promise.all([page.waitForEvent("download"), page.evaluate(() => document.getElementById("backup-export").click())]);
assert.match(dl.suggestedFilename(), /^pedagua-backup-\d{4}-\d{2}-\d{2}\.json$/);
const bkPath = await dl.path();
const bk = JSON.parse((await import("node:fs")).readFileSync(bkPath, "utf8"));
assert.equal(bk.app, "pedagua"); assert.ok(Array.isArray(bk.settings.home), "o backup traz a casa");
await page.setInputFiles("#backup-file", bkPath); await page.waitForTimeout(400);
assert.match(await page.textContent(".confirm-box"), /Substituir os dados/);
await page.evaluate(() => document.getElementById("backup-apply").click()); await page.waitForTimeout(300);
assert.match(await page.textContent("#backup-msg"), /Backup importado/);
await page.setInputFiles("#backup-file", { name: "x.json", mimeType: "application/json", buffer: Buffer.from("{}") }); await page.waitForTimeout(300);
assert.match(await page.textContent("#backup-msg"), /não é um backup/);
await page.click("#settings-done"); await page.waitForTimeout(300);

assert.ok(await page.evaluate(async () => { document.getElementById("open-settings").click(); await new Promise(r => setTimeout(r, 300)); const ok = !document.getElementById("report"); document.getElementById("settings-done").click(); return ok; }), "o Relatar problema saiu dos Ajustes");

// aparência: clara/escura fica salva e vale na hora
await page.click("#open-settings"); await page.waitForTimeout(300);
await page.evaluate(() => document.getElementById("theme-dark").click()); await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
await page.evaluate(() => document.getElementById("theme-auto").click()); await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => document.documentElement.dataset.theme ?? null), null);
await page.click("#settings-done"); await page.waitForTimeout(300);

// rotina: com a saída daqui a 20 min, a tela inicial sugere o trajeto
const soon = await page.evaluate(() => { const d = new Date(Date.now() + 20 * 60e3); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); });
await page.click("#open-settings"); await page.waitForTimeout(300);
// Ajustes em blocos: tudo fechado (casa e trabalho já definidos), com o resumo no título
assert.equal(await page.evaluate(() => [...document.querySelectorAll("#settings details[open]")].length), 0, "com casa e trabalho definidos, os blocos começam fechados");
assert.match(await page.textContent("#sec-places summary"), /Meus lugares.*lugar/s);
await page.click("#sec-routine summary"); await page.waitForTimeout(200);
await page.fill("#t-ida", soon);
await page.click("#settings-done"); await page.waitForTimeout(400);
assert.match(await page.textContent(".routine"), /Indo para o Trabalho\?.*em (19|20|21) min/);
await page.evaluate(() => document.querySelector(".routine").click());
await page.waitForTimeout(1200);
assert.match(await page.textContent(".triphead"), /Trabalho/);
assert.equal(await page.inputValue("#dep"), soon, "o trajeto da rotina já vem com o horário da saída");
// botão voltar do celular fecha o trajeto em vez de sair do app
await page.goBack(); await page.waitForTimeout(600);
assert.ok(await page.locator(".whereto").count() === 1, "voltar deve fechar o trajeto");

// tocar e segurar no mapa (clique direito no computador): "Ir para cá" monta o trajeto até o ponto
const mapBox = await page.locator("#map").boundingBox();
await page.mouse.click(mapBox.x + mapBox.width * 0.7, mapBox.y + 120, { button: "right" });
await page.waitForTimeout(500);
assert.ok(await page.locator(".drop").count() === 1, "deve abrir o alfinete com as opções");
await page.evaluate(() => document.querySelector('.drop [data-a="save"]').click()); await page.waitForTimeout(400);
assert.ok(await page.evaluate(() => document.getElementById("places")?.open), "Salvar lugar no mapa abre Meus lugares");
assert.ok((await page.inputValue("#pl-name")).length > 0, "com o nome da rua já preenchido");
// o botão grande de baixo salva (antes dizia "Pronto" e fechava sem salvar)
assert.match(await page.textContent("#places .dlg-foot .btn"), /^Salvar "/, "com um ponto escolhido, o botão de baixo é Salvar");
await page.evaluate(() => document.querySelector('#places [aria-label="Fechar"]').click()); await page.waitForTimeout(300);
await page.mouse.click(mapBox.x + mapBox.width * 0.7, mapBox.y + 120, { button: "right" }); await page.waitForTimeout(500);
await page.evaluate(() => document.querySelector('.drop [data-a="dest"]').click());
await page.waitForTimeout(1200);
assert.match(await page.textContent(".triphead"), /Rua 9|Ponto no mapa/);
await page.evaluate(() => document.querySelector('[aria-label="Fechar trajeto"]').click());
await page.waitForTimeout(500);
assert.match(await page.textContent(".sc.recent"), /Rua 9|Ponto no mapa/, "o ponto usado vira atalho de destino recente (o mais recente primeiro)");
// fechar sem querer: "Desfazer" reabre o trajeto
assert.ok(await page.locator("#undo").count() === 1, "fechar o trajeto oferece desfazer");
await page.evaluate(() => document.getElementById("undo").click()); await page.waitForTimeout(800);
assert.ok(await page.locator(".triphead").count() === 1, "desfazer reabre o trajeto");
// atalhos de teclado: Esc fecha o trajeto, "/" vai para a busca (e digitar "r" na busca não atualiza)
await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press("Escape"); await page.waitForTimeout(500);
assert.ok(await page.locator(".triphead").count() === 0, "Esc fecha o trajeto");
await page.keyboard.press("/"); await page.waitForTimeout(150);
assert.equal(await page.evaluate(() => document.activeElement?.id), "where", '"/" leva para a busca');
await page.keyboard.press("r"); await page.waitForTimeout(150);
assert.equal(await page.inputValue("#where"), "r", "a tecla vira texto enquanto você digita");
await page.fill("#where", ""); await page.evaluate(() => document.activeElement?.blur());
await page.waitForTimeout(300);

// montar o trajeto pelo atalho do trabalho (o radar já mostra chuva: cada imagem do radar é guardada depois de lida)
radarRain = true;
await page.evaluate(() => [...document.querySelectorAll(".sc")].find(b => b.textContent.includes("Trabalho")).click());
await page.waitForTimeout(1200);
assert.match(await page.textContent(".triphead"), /Você.*Trabalho/s);
assert.ok((await page.locator(".triphead").boundingBox()).height < 80, "o cabeçalho do trajeto cabe numa linha");
const title = await page.textContent("#v-title");
assert.ok(title && !/Carregando|Olhando/.test(title), "veredito do trajeto deve aparecer: " + title);
assert.ok((await page.locator("#timeline li").count()) >= 2, "linha do tempo deve ter trechos");
assert.ok((await page.locator(".rt").count()) >= 2, "deve listar rotas alternativas");
assert.match(await page.textContent("#routes"), /70% em ciclovia/);
// legenda e barra do "pode chover": a amostra tem os pontinhos e a regra da barra existe (já se perdeu uma vez)
assert.equal(await page.locator(".legend .lg-maybe circle").count(), 3, "a amostra de pode chover mostra os pontinhos azuis");
assert.ok(await page.evaluate(() => [...document.styleSheets].some(ss => { try { return [...ss.cssRules].some(r => r.cssText.includes("routebar i.maybe")); } catch { return false; } })), "a regra dos pontinhos da barra do trajeto está no CSS");
assert.match(await page.textContent("#routes"), /mais ciclovia/);
// escolher a rota tocando nela no mapa (faixa larga, fácil de acertar com o dedo)
const before = await page.getAttribute('.rt[aria-checked="true"]', "data-i");
await page.evaluate(() => { const hits = [...document.querySelectorAll("path.route-hit")]; hits[0].dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 0, clientY: 0 })); });
await page.waitForTimeout(500);
assert.notEqual(await page.getAttribute('.rt[aria-checked="true"]', "data-i"), before, "tocar numa rota alternativa no mapa escolhe ela");
await page.evaluate(i => document.querySelector(`.rt[data-i="${i}"]`).click(), before); await page.waitForTimeout(400);
// ir por outro caminho: tocar na rota escolhida e arrastar o ponto
const dragRoute = async frac => {
  const pt = await page.evaluate(f => {
    const hits = [...document.querySelectorAll("path.route-hit")], p = hits[hits.length - 1], L = p.getTotalLength(), q = p.getPointAtLength(L * f), m = p.getScreenCTM();
    const x = q.x * m.a + q.y * m.c + m.e, y = q.x * m.b + q.y * m.d + m.f;
    p.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x, clientY: y })); return { x, y };
  }, frac);
  await page.waitForTimeout(300);
  const h = await page.locator(".rhandle").boundingBox();
  assert.ok(h, "tocar na rota mostra o ponto para arrastar");
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2); await page.mouse.down();
  await page.mouse.move(h.x + 40, h.y - 30, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(1400);
  return pt;
};
await dragRoute(0.5);
assert.match(await page.textContent(".triphead"), /Passando pelo ponto escolhido/);
await dragRoute(0.25);
assert.equal(await page.evaluate(() => [...document.querySelectorAll(".pin b")].filter(b => b.textContent === "P").length), 1, "arrastar de novo troca o ponto (um ponto só)");
await page.evaluate(() => document.querySelector('.triphead [aria-label="Remover ponto de passagem"]').click()); await page.waitForTimeout(1200);
assert.ok(await page.locator("#route-save").count() === 0, "sem o botão de salvar no trajeto (salvar é pelo histórico)");
assert.match(await page.textContent("#alert"), /INMET/);
assert.ok(await page.evaluate(() => !document.getElementById("alert").classList.contains("compact")), "na primeira vez, o alerta aparece por inteiro");
assert.match(await page.textContent("#batt-txt"), /% da bateria/);
assert.ok((await page.locator(".rlabel").count()) >= 2, "cada rota deve ter etiqueta de tempo e chuva no mapa");

// trocar o destino pelo cabeçalho e voltar para o trabalho
const pickDest = async name => {
  await page.evaluate(() => document.querySelector('.triphead button.end[aria-label^="Trocar destino"]').click());
  await page.waitForTimeout(300);
  await page.evaluate(n => [...document.querySelectorAll(".endpick .sc")].find(b => b.textContent.includes(n)).click(), name);
  await page.waitForTimeout(1200);
};
await pickDest("Casa");
assert.match(await page.textContent(".triphead"), /Casa/);
await pickDest("Trabalho");
assert.match(await page.textContent(".triphead"), /Trabalho/);

// planejar amanhã: o botão "Amanhã" muda a saída para o dia seguinte
await page.evaluate(() => document.getElementById("dep-tomorrow").click()); await page.waitForTimeout(400);
assert.equal(await page.getAttribute("#dep-tomorrow", "aria-pressed"), "true");
// escolher a data: daqui a 3 dias busca a previsão até lá e avisa que é tendência
{
  const d3 = await page.evaluate(() => { const d = new Date(Date.now() + 3 * 86400e3); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
  // (com a gaveta baixa a linha de saída fica escondida: preenche o campo direto, como faria o seletor de data)
  await page.evaluate(v => { const i = document.getElementById("dep-date"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, v); i.dispatchEvent(new Event("input", { bubbles: true })); }, d3);
  await page.waitForTimeout(1800);
  assert.equal(await page.inputValue("#dep-date"), d3, "a data escolhida fica no campo");
  assert.ok(lastHours > 72, "a previsão é buscada até a data escolhida (" + lastHours + " h)");
  assert.match(await page.textContent("#dep-far"), /tendência/);
  assert.equal(await page.getAttribute("#dep-tomorrow", "aria-pressed"), "false", "Amanhã só fica marcado quando a data é amanhã");
}
await page.evaluate(() => document.getElementById("dep-now").click()); await page.waitForTimeout(300);
// melhor hora para sair: 12 h de saídas, rolando para o lado; tocar numa barra lá na frente escolhe aquela saída
assert.equal(await page.locator("#slots .slot").count(), 49, "12 h de saídas, de 15 em 15 min");
await page.evaluate(() => document.getElementById("slots-next").click()); await page.waitForTimeout(700);
assert.ok(await page.evaluate(() => document.getElementById("slots").scrollLeft > 0), "a seta leva para os horários seguintes");
await page.evaluate(() => document.querySelectorAll("#slots .slot")[40].click()); await page.waitForTimeout(400);
assert.equal(await page.getAttribute("#slots .slot:nth-child(41)", "aria-pressed"), "true", "a saída escolhida lá na frente fica marcada");
await page.evaluate(() => document.getElementById("dep-now").click()); await page.waitForTimeout(300);

// modo pedal: a bike aparece no mapa e o pedal termina ao chegar
await page.evaluate(() => document.getElementById("ride").click());
await page.waitForTimeout(800);
await page.waitForSelector("#radar-ahead", { timeout: 5000 }).catch(() => {});
assert.match(await page.textContent("#radar-ahead"), /Radar:.*chuva/s, "no pedal, o radar ao vivo avisa da chuva no caminho");
radarRain = false;
assert.ok(await page.locator(".bike-disc").count() === 1, "deve mostrar a bike no mapa durante o pedal");
assert.ok(await page.locator("#voice").count() === 1, "deve ter o botão de voz no pedal");
assert.ok(await page.locator("#share-eta").count() === 1, "botão de avisar que está a caminho no pedal");
assert.ok(await page.locator("#dash").count() === 0, "o modo painel saiu: o mapa fica sempre visível");
assert.match(await page.textContent("#speedo"), /\d+\s*km\/h/, "velocímetro sobre o mapa durante o pedal");
assert.match(await page.textContent(".speedo-wind"), /contra|a favor|vento fraco/);
assert.match(await page.textContent("#next-turn"), /\d+(,\d)? (m|km).*(siga em frente|até Trabalho|vire|mantenha-se)/s, "cartão da próxima manobra no pedal");
assert.ok(await page.locator("#radar-play").count() === 0, "no pedal, sem a animação do radar para não poluir o mapa");
assert.ok(await page.evaluate(() => { const r = document.getElementById("ride").getBoundingClientRect(); return r.bottom <= innerHeight && r.top > 0; }), "o botão de encerrar fica visível sem abrir a gaveta");
// encerrar pede confirmação: "Continuar pedalando" mantém o pedal
await page.evaluate(() => document.getElementById("ride").click()); await page.waitForTimeout(300);
assert.ok(await page.evaluate(() => document.getElementById("end").open), "encerrar o pedal pede confirmação");
assert.match(await page.textContent("#end"), /Faltam \d+,\d km/);
await page.click("#end-cancel"); await page.waitForTimeout(300);
assert.ok(!(await page.evaluate(() => document.getElementById("end").open)) && await page.locator(".bike-disc").count() === 1, "continuar pedalando mantém o pedal");
assert.ok(await page.evaluate(() => !!document.querySelector("body > video")), "o vídeo da janela flutuante fica preparado ao iniciar o pedal");
assert.match(await page.textContent("#v-title"), /Chuva em|Seco até|Chuva no seu trecho/);
// visor do pedal: chuva à frente e chance; bússola girando o mapa com a direção
assert.ok(await page.locator("#s-ahead").count() === 1 && await page.locator("#s-prob").count() === 1, "o visor mostra a chuva à frente e a chance");
await ctx.setGeolocation({ latitude: -15.876 + 0.073 * 0.2, longitude: -48.093 + 0.137 * 0.2 }); await page.waitForTimeout(1200);
assert.ok(await page.locator("#compass").count() === 1, "botão de bússola no pedal");
assert.ok(await page.evaluate(() => Math.round(window.__pedaguaMap.getBearing()) !== 0), "no modo bússola o mapa gira com a direção");
assert.ok(await page.evaluate(() => { const b = document.querySelector(".bike-disc").getBoundingClientRect(), m = document.getElementById("map").getBoundingClientRect(), vis = m.height - parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sheet") || "0"); return b.top + b.height / 2 - m.top > vis * 0.55; }), "no mapa bússola a bike fica mais para baixo, mostrando o caminho à frente");
// o app fechou no meio do pedal: ao reabrir, oferece continuar de onde parou
await page.waitForTimeout(10500); await ctx.setGeolocation({ latitude: -15.876 + 0.073 * 0.21, longitude: -48.093 + 0.137 * 0.21 }); await page.waitForTimeout(1200);
await page.reload(); await page.waitForTimeout(1800);
assert.match(await page.textContent("#resume-title"), /Continuar o pedal até Trabalho/);
await page.click("#resume-go"); await page.waitForTimeout(2000);
assert.ok(await page.locator(".bike-disc").count() === 1 && await page.locator("#resume-title").count() === 0, "continuar retoma o pedal");
assert.ok(await page.evaluate(() => { const r = JSON.parse(localStorage.getItem("pedalclima.ride.v1")); return r && Date.now() - r.startedAt > 10e3; }), "o pedal retomado mantém a hora de início");

// fora da rota por ~12 s: recalcula sozinho a partir de onde você está
await ctx.setGeolocation({ latitude: -15.876 + 0.073 * 0.3 + 0.006, longitude: -48.093 + 0.137 * 0.3 - 0.004 });
await page.waitForTimeout(1500);
assert.match(await page.textContent(".offroute"), /recalculando/);
await page.waitForTimeout(12500);
await ctx.setGeolocation({ latitude: -15.876 + 0.073 * 0.3 + 0.0062, longitude: -48.093 + 0.137 * 0.3 - 0.004 });
await page.waitForTimeout(2500);
await ctx.setGeolocation({ latitude: -15.876 + 0.073 * 0.3 + 0.0063, longitude: -48.093 + 0.137 * 0.3 - 0.0041 });
await page.waitForTimeout(1500);
assert.ok(await page.locator(".offroute").count() === 0, "depois do recálculo automático, você volta a estar na rota");
assert.ok(await page.locator(".bike-disc").count() === 1, "o pedal continua depois de recalcular");
assert.ok(await page.evaluate(() => document.getElementById("hero").classList.contains("compact")), "no pedal, a gaveta baixa mostra a faixa compacta");
assert.ok(await page.evaluate(() => (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sheet")) || 0) < innerHeight * 0.4), "o mapa fica com a maior parte da tela no pedal");
assert.ok(await page.locator("path.ride-trail").count() === 1, "o caminho já pedalado continua no mapa depois de recalcular");
assert.match(await page.textContent("#live-txt"), /\d+,\d km feitos/, "os km feitos continuam contando depois de recalcular");
const work = await page.evaluate(() => JSON.parse(localStorage.getItem("pedalclima.v1")).work);
// anda uns metros em ritmo de bike (o caminho gravado ignora saltos impossíveis do GPS)
for (let k = 1; k <= 3; k++) { await ctx.setGeolocation({ latitude: -15.876 + 0.073 * 0.3 + 0.0063 + k * 0.0002, longitude: -48.093 + 0.137 * 0.3 - 0.0041 }); await page.waitForTimeout(1400); }
await ctx.setGeolocation({ latitude: work[0], longitude: work[1] });
await page.waitForTimeout(1200);
assert.equal(await page.textContent("#v-title"), "Você chegou");
assert.ok(await page.evaluate(() => !!document.getElementById("fb")), "deve perguntar se a previsão acertou");
assert.match(await page.textContent(".summary"), /\d+,\d km.*\d+ min/s);
assert.ok(await page.locator("#share").count() === 1, "deve ter o botão de compartilhar o resumo");
assert.match(await page.textContent("#sum-save"), /Salvar este caminho como minha rota/, "na chegada, dá para guardar o caminho feito (com os desvios) como rota sua");
// o pedal concluído entra no histórico
await page.click("#open-history"); await page.waitForTimeout(400);
assert.ok((await page.locator(".hist-list li").count()) >= 1, "o pedal deve aparecer em Seus pedais");
assert.match(await page.textContent(".hist-totals"), /Esta semana.*1 pedal/s);
assert.equal(await page.locator(".weeks-bars .wbar").count(), 8, "gráfico das últimas 8 semanas");
assert.match(await page.textContent(".weeks-sel"), /Esta semana: \d+,\d km · 1 pedal/);
assert.ok(await page.locator("#share-week").count() === 1, "botão de compartilhar a semana");
// conquistas: CO₂, calorias, sequência e meta do mês; manutenção com "Feito"
assert.match(await page.textContent(".ach"), /kg.*CO₂.*kcal.*dia/s);
assert.match(await page.textContent("#ach-avoided"), /\d+ chuvas? evitadas?/, "contador de chuvas evitadas em Seus pedais");
await page.click("#goal-edit"); await page.fill("#goal-km", "50"); await page.click(".goal-form .btn"); await page.waitForTimeout(200);
assert.match(await page.textContent(".goal-head"), /de 50 km/);
assert.ok(await page.locator(".goal-bar").count() === 1, "barra da meta");
assert.match(await page.textContent(".maint"), /Lubrificar a corrente.*Calibrar os pneus.*Revisão/s);
await page.click("#maint-tires"); await page.waitForTimeout(200);
assert.match(await page.textContent(".maint li:nth-child(2)"), /daqui a 7 dias/);
// o pedal guarda o caminho feito: tocar nele mostra o desenho e "Usar como minha rota"
assert.ok(await page.evaluate(() => (JSON.parse(localStorage.getItem("pedalclima.v1")).history[0].track || []).length >= 3), "o histórico guarda o caminho do pedal");
await page.click(".hist-list li button.hist-row"); await page.waitForTimeout(300);
assert.ok(await page.locator(".track-preview").count() === 1, "mostra o desenho do caminho");
const [gpx] = await Promise.all([page.waitForEvent("download"), page.click("#hist-gpx")]);
assert.match(gpx.suggestedFilename(), /^pedagua-\d{4}-\d{2}-\d{2}-\d{4}-trabalho\.gpx$/);
const gpxText = (await import("node:fs")).readFileSync(await gpx.path(), "utf8");
assert.ok(/<type>cycling<\/type>/.test(gpxText) && (gpxText.match(/<trkpt /g) || []).length >= 3, "GPX com o caminho e horários");
await page.click("#hist-use"); await page.fill("#route-name", "Caminho do pedal"); await page.click("#route-save-ok"); await page.waitForTimeout(800);
assert.match(await page.textContent("#hist-msg"), /Caminho do pedal.*salva/);
assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("pedalclima.v1")).savedRoutes.map(r => r.name).join("|")), "Caminho do pedal");
await page.evaluate(() => [...document.querySelectorAll("#history .dlg-foot .btn")][0].click()); await page.waitForTimeout(300);
// importar uma rota de um print: escolhe De/Para, envia o print e toca no começo e no fim da linha
await page.click("#open-settings"); await page.waitForTimeout(300);
await page.evaluate(() => document.getElementById("import-open").click()); await page.waitForTimeout(300);
await page.selectOption("#imp-from", "home"); await page.selectOption("#imp-to", "work");
await page.setInputFiles("#imp-file", { name: "print.png", mimeType: "image/png", buffer: M.routeShot() }); await page.waitForTimeout(600);
assert.match(await page.textContent("#imp-hint"), /começo/);
const box = await page.locator(".imp-img").boundingBox(), at = (x, y) => [box.x + x / 360 * box.width, box.y + y / 640 * box.height];
await page.mouse.click(...at(62, 500)); await page.waitForTimeout(200);
assert.match(await page.textContent("#imp-hint"), /fim/);
await page.mouse.click(...at(300, 122)); await page.waitForTimeout(1500);
assert.match(await page.textContent("#imp-hint"), /Rota encontrada: \d+,\d km/);
assert.ok(await page.locator(".imp-img polyline").count() === 1, "mostra a linha encontrada por cima do print");
await page.fill("#route-name", "Rota do print"); await page.click("#route-save-ok"); await page.waitForTimeout(800);
assert.match(await page.textContent("#import-msg"), /Rota do print.*importada/);
const imported = await page.evaluate(() => JSON.parse(localStorage.getItem("pedalclima.v1")).savedRoutes.find(r => r.name === "Rota do print"));
const hw = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem("pedalclima.v1")); return [s.home, s.work]; });
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.005;
assert.ok(near(imported.line[0], hw[0]) && near(imported.line[imported.line.length - 1], hw[1]), "a rota importada começa em Casa e termina no Trabalho");
// importar GPX (Strava, Komoot, Google My Maps...): lê o caminho e o nome do arquivo e salva como rota
await page.setInputFiles("#gpx-file", { name: "passeio.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from('<?xml version="1.0"?><gpx version="1.1"><trk><name>Volta do lago</name><trkseg><trkpt lat="-10.10" lon="-50.10"/><trkpt lat="-10.11" lon="-50.09"/><trkpt lat="-10.12" lon="-50.08"/></trkseg></trk></gpx>') });
await page.waitForTimeout(300);
assert.equal(await page.inputValue("#route-name"), "Volta do lago", "o nome vem do arquivo");
await page.evaluate(() => document.getElementById("route-save-ok").click()); await page.waitForTimeout(400);
assert.match(await page.textContent("#import-msg"), /Volta do lago.*GPX/);
assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem("pedalclima.v1")).savedRoutes.some(r => r.name === "Volta do lago" && r.line.length >= 2)), "a rota do GPX fica salva");
await page.setInputFiles("#gpx-file", { name: "nada.gpx", mimeType: "text/plain", buffer: Buffer.from("isto não é gpx") }); await page.waitForTimeout(300);
assert.match(await page.textContent("#import-msg"), /não parece um GPX/);
await page.click("#settings-done"); await page.waitForTimeout(300);

// fechar o trajeto volta para a tela inicial
await page.evaluate(() => document.querySelector('[aria-label="Fechar trajeto"]').click());
await page.waitForTimeout(500);
assert.ok(await page.locator(".whereto").count() === 1, "deve voltar para a tela inicial");

// atalho do ícone do app: ?ir=trabalho abre o trajeto direto e limpa o endereço
await page.goto(APP + "?ir=trabalho"); await page.waitForTimeout(2000);
assert.match(await page.textContent(".triphead"), /Trabalho/);
assert.ok(!page.url().includes("ir="), "o endereço fica limpo depois do atalho");
assert.ok(await page.evaluate(() => document.getElementById("alert").classList.contains("compact")), "alerta do INMET já visto aparece numa linha só na próxima abertura");
await page.evaluate(() => document.querySelector('[aria-label="Fechar trajeto"]').click()); await page.waitForTimeout(500);

// rotas salvas que só cobrem um trecho: saindo ~450 m do começo do "Caminho do pedal" até perto do fim dele,
// o pedaço que serve aparece sozinho entre as opções (ligado pelo roteador); e dá para escolher uma rota salva à mão
await ctx.setGeolocation({ latitude: -15.8722, longitude: -48.0925 }); await page.waitForTimeout(1200);
{
  const end = [-15.8492, -48.0575];
  // o ponto fica na parte de cima do mapa, longe do aviso "Trajeto fechado" e da gaveta
  await page.evaluate(e => { const m = globalThis.__pedaguaMap; m.setView(e, 14, { animate: false }); m.panBy([0, 180], { animate: false }); }, end); await page.waitForTimeout(400);
  const pt = await page.evaluate(e => { const p = globalThis.__pedaguaMap.latLngToContainerPoint(e); return [p.x, p.y]; }, end);
  const mb = await page.locator("#map").boundingBox();
  await page.mouse.click(mb.x + pt[0], mb.y + pt[1], { button: "right" }); await page.waitForTimeout(500);
  await page.evaluate(() => document.querySelector('.drop-pop [data-a="dest"]').click()); await page.waitForTimeout(2500);
}
assert.ok(await page.locator(".rt .badge.mine").count() >= 1, "um trecho salvo que serve para o trajeto aparece entre as opções");
await page.evaluate(() => document.getElementById("saved-pick").click()); await page.waitForTimeout(300);
assert.ok(await page.locator(".saved-item").count() === 3, "a lista mostra as rotas salvas");
assert.match(await page.textContent(".saved-list"), /não passa perto deste trajeto/, "a rota que não serve aparece desabilitada");
await page.evaluate(() => document.querySelector('.rt:not([aria-checked="true"])')?.click()); await page.waitForTimeout(300);
await page.evaluate(() => document.getElementById("saved-pick").click()); await page.waitForTimeout(300);
await page.evaluate(() => document.getElementById("saved-pick").click()); await page.waitForTimeout(300);
await page.evaluate(() => [...document.querySelectorAll(".saved-item")].find(b => !b.disabled && b.textContent.includes("Caminho do pedal"))?.click()); await page.waitForTimeout(1500);
assert.match(await page.textContent('.rt[aria-checked="true"]'), /Caminho do pedal/, "escolher uma rota salva a coloca em uso");
await page.evaluate(() => document.querySelector('[aria-label="Fechar trajeto"]').click()); await page.waitForTimeout(500);

// Compartilhar → Pedágua no Google Maps: abre Meus lugares com o lugar, o mapinha e o aviso de posição aproximada
await page.goto(APP + "?title=" + encodeURIComponent("Academia Compartilhada") + "&text=" + encodeURIComponent("Academia Compartilhada\nRua 9, 12 - Bairro Z, Cidade - UF, 72000-000\nhttps://maps.app.goo.gl/xyz"));
await page.waitForTimeout(2200);
assert.ok(await page.evaluate(() => document.getElementById("places")?.open), "o compartilhamento abre Meus lugares");
assert.equal(await page.inputValue("#pl-name"), "Academia Compartilhada");
assert.equal(await page.getAttribute("#pl-kind-academia", "aria-checked"), "true");
assert.ok(await page.locator(".minimap .leaflet-marker-icon").count() === 1, "mapinha com o alfinete para acertar");
assert.match(await page.textContent("#pl-precise"), /aproximada/);
assert.ok(!page.url().includes("text="), "o endereço da página fica limpo");
await page.click("#pl-save"); await page.waitForTimeout(300);
if (await page.locator("#pl-dup").count()) { await page.click("#pl-save"); await page.waitForTimeout(300); } // simulações caem no mesmo ponto
assert.match(await page.textContent("#pl-msg"), /Academia Compartilhada/);
await page.evaluate(() => [...document.querySelectorAll("#places .dlg-foot .btn")][0].click()); await page.waitForTimeout(300);

// ciclovias: liga o mapa CyclOSM e a escolha fica salva
await page.evaluate(() => document.getElementById("cycle-toggle").click()); await page.waitForTimeout(400);
assert.ok(await page.evaluate(() => document.getElementById("map").classList.contains("cycle")), "o mapa de ciclovias deve ligar");
assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem("pedalclima.v1")).cycleMap === true), "a escolha das ciclovias fica salva");

// "Estou aqui": quando o aparelho erra a posição, marca à mão pelo mapa (com desfazer e "usar GPS")
{
  const mb = await page.locator("#map").boundingBox();
  await page.mouse.click(mb.x + mb.width * 0.3, mb.y + 140, { button: "right" }); await page.waitForTimeout(500);
  await page.click('.drop-pop [data-a="here"]'); await page.waitForTimeout(600);
  assert.match(await page.textContent(".local-where"), /marcado à mão/);
  const h = await page.evaluate(() => JSON.parse(localStorage.getItem("pedalclima.here.v1")));
  const dot = await page.evaluate(() => { let p = null; globalThis.__pedaguaMap.eachLayer(l => { if (l.getRadius) p = l.getLatLng(); }); return p && [p.lat, p.lng]; });
  assert.ok(h && dot && Math.hypot(h.ll[0] - dot[0], h.ll[1] - dot[1]) < 1e-4, "a posição marcada fica salva e o ponto azul vai para lá");
  await page.reload(); await page.waitForTimeout(1500);
  assert.match(await page.textContent(".local-where"), /marcado à mão/, "a posição marcada continua depois de reabrir");
  await page.evaluate(() => document.getElementById("here-gps").click()); await page.waitForTimeout(600);
  assert.ok(!(await page.textContent(".local-where")).includes("marcado"), '"usar GPS" volta para a localização do aparelho');
  assert.equal(await page.evaluate(() => localStorage.getItem("pedalclima.here.v1")), null);
}

// sem conexão: o clima de onde você está continua aparecendo
offline = true;
await page.reload(); await page.waitForTimeout(1500);
assert.match(await page.textContent("#updated"), /sem conexão/);
assert.match(await page.textContent("#v-title"), /Seco por aqui|Chuva|aqui agora/);

assert.deepEqual(errors, [], "a página não deve ter erros de JavaScript");
assert.deepEqual(cspErrors, [], "nada bloqueado pela política de segurança (CSP)");
await browser.close();
stopping = true; server.kill();
console.log("app.test: ok");
