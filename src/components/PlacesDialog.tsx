import { ChevronDown, ChevronUp, ClipboardPaste, MapPinned, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { duplicateOf } from '../domain/placeDup'
import { KINDS, guessKind, kindOf, type KindId } from '../domain/placeKinds'
import type { LatLon } from '../domain/types'
import { useSettings } from '../store/settings'
import { setPointFromMap } from '../store/actions'
import { useTrip } from '../store/trip'
import { AddressCombo } from './AddressCombo'
import { Dialog } from './Dialog'
import { KindIcon } from './KindIcon'
import { MiniMapPin } from './MiniMapPin'
import { lastView } from '../hooks/location'
import { resolveShared, reverseName } from '../services/places'
import { parseShared, shortLinkOnly, SHORT_LINK_HELP, type SharedPlace } from '../domain/shareParse'

/** Escolha do tipo: fileira de botões com ícone. */
function KindPicker({ value, onChange, idPrefix }: { value: string; onChange: (k: KindId) => void; idPrefix: string }) {
  return (
    <div className="kinds" role="radiogroup" aria-label="Tipo do lugar">
      {KINDS.map(k => (
        <button key={k.id} type="button" role="radio" aria-checked={value === k.id} id={`${idPrefix}-${k.id}`} className="kind" style={{ '--kc': k.color } as React.CSSProperties} onClick={() => onChange(k.id)}>
          <KindIcon kind={k.id} /><span>{k.label}</span>
        </button>
      ))}
    </div>
  )
}

/** "Meus lugares": lugares salvos agrupados por tipo; adicionar, renomear, trocar o tipo, reordenar e apagar. */
export function PlacesDialog() {
  const open = useTrip(s => s.placesOpen)
  const close = () => useTrip.getState().set({ placesOpen: null })
  return (
    <Dialog open={!!open} onClose={close} labelledBy="places-title" className="places-dlg">
      {open && <PlacesBody key={open.ll?.join(',') ?? (open.shared ? 'compartilhado' : 'novo')} start={open} close={close} />}
    </Dialog>
  )
}

function PlacesBody({ start, close }: { start: { ll?: LatLon; name?: string; shared?: SharedPlace; notice?: string }; close: () => void }) {
  const s = useSettings()
  // veio do mapa ("Salvar lugar"): já traz o ponto e o nome da rua
  const [name, setName] = useState((start.name ?? '').split(',')[0].slice(0, 30)), [kind, setKind] = useState<KindId | null>(null)
  const [pt, setPt] = useState<{ ll: LatLon; addr: string } | null>(start.ll ? { ll: start.ll, addr: start.name ?? '' } : null)
  const [editing, setEditing] = useState<string | null>(null), [msg, setMsg] = useState('')
  const [marking, setMarking] = useState(false)
  // ajustando o ponto de um lugar já salvo ('home', 'work' ou o id do lugar)
  const [moving, setMoving] = useState<string | null>(null)
  // lugar repetido: o primeiro toque em Salvar avisa; o segundo salva mesmo assim (trocar ponto ou nome zera o aviso)
  const [dupFor, setDupFor] = useState<{ key: string; msg: string } | null>(null)
  const dupKey = (pt ? pt.ll.join() : '') + '|' + name
  const dup = dupFor?.key === dupKey ? dupFor.msg : null
  // lugar compartilhado de outro app (Google Maps…): procura o ponto pelas coordenadas, endereço, CEP ou nome
  const [sharing, setSharing] = useState(!!start.shared && !start.ll), [precise, setPrecise] = useState<boolean | null>(start.ll ? true : null)
  const nearNow = () => useTrip.getState().me?.pos ?? lastView()?.c ?? null
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])
  /** Procura o ponto do lugar compartilhado/colado e prepara para salvar. */
  function applyShared(sh: SharedPlace) { setSharing(true); setMsg(''); resolveAndShow(sh) }
  function resolveAndShow(sh: SharedPlace) {
    const near = nearNow()
    resolveShared(sh, near).then(r => {
      if (!alive.current) return
      setSharing(false)
      if (r) { setPt({ ll: r.ll, addr: r.addr }); setName(r.name.slice(0, 30)); setPrecise(r.precise) }
      else { setPt({ ll: near ?? [-15.82, -48.0], addr: sh.address ?? '' }); setName((sh.name ?? '').slice(0, 30)); setPrecise(false)
        setMsg('Não achei esse lugar. Arraste o alfinete até ele no mapinha abaixo.') }
    })
  }
  // o estado inicial já começa "procurando" quando veio um compartilhamento
  useEffect(() => { if (start.shared && !start.ll) resolveAndShow(start.shared) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  /** "Colar do Google Maps": lê o que você copiou (código do lugar, endereço ou texto compartilhado). */
  async function pasteFromMaps() {
    let t = ''
    try { t = await navigator.clipboard.readText() } catch { setMsg('O celular não deixou ler o que foi copiado. Toque na busca acima e cole por lá.'); return }
    if (!t.trim()) { setMsg('Nada copiado. No Google Maps, toque no código do lugar (como 2V8R+XG) ou no endereço para copiar.'); return }
    if (shortLinkOnly(t)) { setMsg(SHORT_LINK_HELP); return }
    const sh = parseShared({ text: t }, nearNow() ?? undefined) ?? { address: t.trim().slice(0, 200) }
    applyShared(sh)
  }
  const autoKind = kind ?? guessKind(name)
  function add() {
    if (!pt) return
    const n = (name.trim() || pt.addr.split(',')[0] || 'Lugar').slice(0, 30)
    if (!dup) { const d = duplicateOf(n, pt.ll, s); if (d) { setDupFor({ key: dupKey, msg: d }); return } }
    setDupFor(null)
    s.addPlace(n, pt.addr, pt.ll, autoKind)
    setMsg(`"${n}" salvo em ${kindOf(autoKind).label}.`); setName(''); setKind(null); setPt(null)
  }
  const groups = KINDS.map(k => ({ k, list: s.places.filter(p => kindOf(p.kind ?? guessKind(p.name)).id === k.id) })).filter(g => g.list.length)
  return <>
      <div className="dlg-head">
        <h2 id="places-title">Meus lugares</h2>
        <button className="ibtn" type="button" aria-label="Fechar" style={{ marginLeft: 'auto' }} onClick={close}><X className="i" /></button>
      </div>
      <div className="dlg-body">
        <section className="pl-add" aria-labelledby="pl-add-title">
          <h3 id="pl-add-title">Adicionar lugar</h3>
          {start.notice && !pt && !msg && <p className="note" style={{ margin: 0 }}>{start.notice}</p>}
          {sharing && <p className="note" id="pl-sharing" style={{ margin: 0 }}>Procurando o lugar…</p>}
          {pt
            ? <div className="pl-picked"><span><b>{pt.addr.split(',')[0] || 'Ponto no mapa'}</b><small>{pt.addr.split(',').slice(1).join(',').trim()}</small></span><button className="linkbtn" type="button" onClick={() => { setPt(null); setPrecise(null); setMarking(false) }}>Trocar</button></div>
            : <AddressCombo id="pl-search" label="Endereço do lugar" placeholder="Busque o endereço ou o nome do lugar" value=""
                onPick={(ll, label) => { setPt({ ll, addr: label }); setPrecise(null); if (!name) setName((label || '').split(',')[0].slice(0, 30)) }} />}
          {!pt && !sharing && <div className="pl-alt">
            <button className="btn" type="button" id="pl-mark" onClick={() => { setPt({ ll: nearNow() ?? [-15.82, -48.0], addr: '' }); setPrecise(false); setMarking(true) }}><MapPinned className="i" />Marcar no mapa</button>
            <button className="btn" type="button" id="pl-paste" onClick={pasteFromMaps}><ClipboardPaste className="i" />Colar do Google Maps</button>
          </div>}
          {pt && <>
            <MiniMapPin ll={pt.ll} onMove={ll => {
              setPt(p => p ? { ...p, ll } : p); setPrecise(true)
              // marcando à mão: busca o nome da rua do ponto escolhido (para o endereço e a sugestão de nome)
              if (marking) reverseName(ll).then(n => { if (n) setPt(p => p && p.ll[0] === ll[0] && p.ll[1] === ll[1] ? { ...p, addr: n } : p) })
            }} />
            <p className={'pl-precise' + (precise === false ? ' approx' : '')} id="pl-precise">{marking && precise === false
              ? 'Arraste o alfinete (ou toque no mapa) até o lugar. Não achou? Toque em Satélite e procure o telhado ou o estacionamento.'
              : precise === false
              ? 'Posição aproximada (pelo endereço). Arraste o alfinete até a porta do lugar.'
              : 'Arraste o alfinete ou toque no mapa para acertar o lugar.'}</p>
          </>}
          <input className="pl-name" id="pl-name" type="text" placeholder="Nome (ex.: Academia, Casa da mãe)" aria-label="Nome do lugar" maxLength={30} value={name} onChange={e => setName(e.target.value)} />
          <KindPicker value={autoKind} onChange={setKind} idPrefix="pl-kind" />
          {dup && <p className="note warn-text" id="pl-dup" role="alert" style={{ margin: 0 }}>{dup} Toque em "Salvar mesmo assim" para criar outro.</p>}
          {/* o ponto é (ou tem o nome de) Casa/Trabalho: o mais comum é querer corrigir a Casa/Trabalho, não criar outro */}
          {dup && pt && dupKey2(dup) && <button className="btn" type="button" id="pl-dup-move" onClick={() => {
            const k = dupKey2(dup)!; setPointFromMap(k, pt.ll); refreshOpenTrip()
            setMsg(`${k === 'home' ? 'Casa' : 'Trabalho'} agora fica neste ponto.`); setName(''); setKind(null); setPt(null); setDupFor(null)
          }}><MapPinned className="i" />Mudar {dupKey2(dup) === 'home' ? 'a Casa' : 'o Trabalho'} para este ponto</button>}
          {msg && <p className="note ok-text" id="pl-msg" style={{ margin: 0 }}>{msg}</p>}
        </section>

        {/* Casa e Trabalho também aqui: dá para conferir e acertar o ponto sem ir aos Ajustes */}
        <section className="pl-group pl-hw" aria-label="Casa e trabalho">
          <h3><span className="kdot"><MapPinned className="i" /></span>Casa e trabalho</h3>
          <ul className="pl-list">
            {(['home', 'work'] as const).map(k => {
              const set = k === 'home' ? s.homeSet : s.workSet, label = k === 'home' ? 'Casa' : 'Trabalho'
              return (
                <li key={k}>
                  <div className="pl-row">
                    <span className={'tag ' + k} aria-hidden="true">{label[0]}</span>
                    <div className="pname"><b>{label}</b><small>{set ? s.names[k] || 'Ponto marcado no mapa' : 'Ainda não definido'}</small></div>
                    <div className="pact"><button className="btn sm-btn" type="button" id={'pl-move-' + k} aria-expanded={moving === k} onClick={() => setMoving(moving === k ? null : k)}>{set ? 'Ajustar' : 'Definir'}</button></div>
                  </div>
                  {moving === k && <PointEditor ll={set ? s[k] : nearNow() ?? s[k]} label={label} onCancel={() => setMoving(null)}
                    onSave={ll => { setPointFromMap(k, ll); setMoving(null); refreshOpenTrip(); setMsg(`${label} atualizado${k === 'home' ? 'a' : ''}.`) }} />}
                </li>
              )
            })}
          </ul>
        </section>

        {groups.length ? groups.map(({ k, list }) => (
          <section key={k.id} className="pl-group" aria-label={k.label}>
            <h3 style={{ '--kc': k.color } as React.CSSProperties}><span className="kdot"><KindIcon kind={k.id} /></span>{k.label}</h3>
            <ul className="pl-list">
              {list.map(p => {
                const i = s.places.indexOf(p)
                return (
                  <li key={p.id}>
                    <div className="pl-row">
                      <div className="pname"><input aria-label={'Nome de ' + p.name} defaultValue={p.name} maxLength={30} onBlur={e => s.renamePlace(p.id, e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} /><small>{p.addr || 'Ponto marcado no mapa'}</small></div>
                      <div className="pact">
                        <button className="ibtn sm" type="button" aria-label={'Trocar o tipo de ' + p.name} aria-expanded={editing === p.id} onClick={() => setEditing(editing === p.id ? null : p.id)}><KindIcon kind={k.id} /></button>
                        <button className="ibtn sm" type="button" aria-label={'Ajustar o local de ' + p.name + ' no mapa'} aria-expanded={moving === p.id} onClick={() => setMoving(moving === p.id ? null : p.id)}><MapPinned className="i" /></button>
                        <button className="ibtn sm" type="button" aria-label={'Subir ' + p.name} disabled={i === 0} onClick={() => s.shiftPlace(p.id, -1)}><ChevronUp className="i" /></button>
                        <button className="ibtn sm" type="button" aria-label={'Descer ' + p.name} disabled={i === s.places.length - 1} onClick={() => s.shiftPlace(p.id, 1)}><ChevronDown className="i" /></button>
                        <button className="ibtn sm" type="button" aria-label={'Apagar ' + p.name} onClick={() => s.removePlace(p.id)}><Trash2 className="i" /></button>
                      </div>
                    </div>
                    {moving === p.id && <PointEditor ll={[p.lat, p.lon]} label={p.name} onCancel={() => setMoving(null)}
                      onSave={async ll => {
                        s.movePlace(p.id, ll); setMoving(null); setMsg(`"${p.name}" agora fica no ponto escolhido.`)
                        const n = await reverseName(ll); if (n) useSettings.getState().patch({ places: useSettings.getState().places.map(x => x.id === p.id ? { ...x, addr: n } : x) })
                      }} />}
                    {editing === p.id && <KindPicker value={k.id} idPrefix={'k-' + p.id} onChange={nk => { s.setPlaceKind(p.id, nk); setEditing(null) }} />}
                  </li>
                )
              })}
            </ul>
          </section>
        )) : <p className="note" style={{ margin: 0 }}>Nenhum lugar ainda. Busque acima ou toque em "Marcar no mapa" e arraste o alfinete até o lugar. Também dá para usar a estrela ☆ ao lado de um resultado de busca.</p>}
        {groups.length > 0 && <p className="note" style={{ margin: 0 }}>Casa e Trabalho ficam em Ajustes. A ordem aqui é a mesma dos atalhos da tela inicial.</p>}
      </div>
      {/* com um ponto escolhido, o botão grande (ao alcance do polegar) salva: antes ele dizia "Pronto" e fechava sem salvar */}
      <div className="dlg-foot">{pt
        ? <button className="btn primary pl-save" type="button" id="pl-save" onClick={add}><Plus className="i" />{dup ? 'Salvar mesmo assim' : `Salvar ${name.trim() ? `"${name.trim()}"` : 'lugar'}`}</button>
        : <button className="btn primary" type="button" id="pl-done" onClick={close}>Pronto</button>}</div>
  </>
}

/** Casa ou Trabalho a que o aviso de repetido se refere (para oferecer "Mudar a Casa para este ponto"). */
const dupKey2 = (msg: string): 'home' | 'work' | null => msg.includes('sua Casa') ? 'home' : msg.includes('seu Trabalho') ? 'work' : null

/** Recalcula o trajeto aberto quando Casa ou Trabalho mudam de lugar. */
function refreshOpenTrip() { const t = useTrip.getState(); if (t.mode === 'trip' && !t.ride) { t.set({ routes: [] }); t.refresh() } }

/** Acertar o ponto de um lugar já salvo: busca outro endereço ou arraste o alfinete (com satélite). */
function PointEditor({ ll, label, onSave, onCancel }: { ll: LatLon; label: string; onSave: (ll: LatLon) => void; onCancel: () => void }) {
  const [p, setP] = useState<LatLon>(ll)
  return (
    <div className="pl-edit">
      <AddressCombo id="pl-edit-search" label={'Buscar outro endereço para ' + label} placeholder="Buscar outro endereço (opcional)" value="" onPick={next => setP(next)} />
      <MiniMapPin ll={p} onMove={setP} />
      <p className="pl-precise">Arraste o alfinete (ou toque no mapa) até o ponto certo. Em Satélite fica mais fácil achar o prédio.</p>
      <div className="row">
        <button className="btn primary" type="button" id="pl-edit-save" onClick={() => onSave(p)}>Salvar este ponto</button>
        <button className="btn" type="button" onClick={onCancel}>Cancelar</button>
      </div>
    </div>
  )
}
