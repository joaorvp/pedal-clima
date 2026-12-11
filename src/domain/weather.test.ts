import { describe, expect, it } from 'vitest'
import { checklist, rideVerdict, timelineGroups, verdict, type TripCtx } from './advice'
import { clearTime, darkness, evaluate, isRainy, mayRain, returnPlan } from './weather'
import { sampleRoute } from './testData'

const now = Math.floor(Date.now() / 900e3) * 900e3
const ctx = (route = sampleRoute(now / 1000)): TripCtx => ({ route, dir: 'ida', speed: 22, probTh: 50, depLabel: 'Saída de casa', arrLabel: 'Chegada no trabalho', now })

describe('avaliação do trajeto', () => {
  it('encontra chuva só no trecho do meio', () => {
    const c = ctx(), ev = evaluate(c.route, 'ida', now, 22)
    expect(ev.exposure).toBeGreaterThan(0.15)
    const groups = timelineGroups(ev)
    expect(groups[0].c).toBe(0); expect(groups.some(g => g.c >= 1)).toBe(true); expect(groups.at(-1)!.c).toBe(0)
  })
  it('manda levar a capa e diz onde a chuva começa', () => {
    const c = ctx(), v = verdict(evaluate(c.route, 'ida', now, 22), c)
    expect(v.title).toBe('Leve a capa'); expect(v.sub).toMatch(/a partir de km \d+/)
  })
  it('diz que pode ir tranquilo sem chuva', () => {
    const c = ctx(sampleRoute(now / 1000, false)), ev = evaluate(c.route, 'ida', now, 22)
    expect(isRainy(ev)).toBe(false); expect(verdict(ev, c).title).toBe('Pode ir tranquilo')
  })
  it('acha o horário em que a chuva passa', () => {
    const c = ctx(), t = clearTime(c.route, 'ida', now, 22)
    expect(t).not.toBeNull(); expect(t!).toBeGreaterThan(now)
  })
  it('no modo pedal, conta a distância até a chuva', () => {
    const c = ctx(), v = rideVerdict(evaluate(c.route, 'ida', now, 22), c, 1, 0, 22)
    expect(v.title).toMatch(/^Chuva em \d/)
  })
  it('lembra do farol quando a viagem pega o anoitecer', () => {
    const c = ctx(), ev = evaluate(c.route, 'ida', now, 22), set = ev.arr / 1000 - 300
    expect(darkness({ sunrise: [set - 12 * 3600], sunset: [set] }, ev)?.kind).toBe('set')
    expect(checklist(ev, c, { sunrise: [set - 12 * 3600], sunset: [set] }, null).some(i => /Escurece/.test(i.title))).toBe(true)
  })
})

describe('chegada com o vento', async () => {
  const { windSpeed } = await import('./weather')
  it('vento contra deixa mais lento, a favor um pouco mais rápido, com limites', () => {
    expect(windSpeed(18, 10)).toBeCloseTo(14.5, 5)
    expect(windSpeed(18, -10)).toBeCloseTo(20, 5)
    expect(windSpeed(18, 60)).toBeCloseTo(18 * 0.55, 5)
    expect(windSpeed(18, -60)).toBeCloseTo(18 * 1.25, 5)
  })
  it('a duração do trajeto muda com o vento previsto e não muda com wind: false', () => {
    const r = sampleRoute(now / 1000)
    const plain = evaluate(r, 'ida', now, 18, { wind: false }), withWind = evaluate(r, 'ida', now, 18)
    expect(plain.dur).toBeCloseTo(r.total / 18 * 3600e3, -3)
    if (Math.abs(withWind.head) >= 1) expect(Math.sign(withWind.dur - plain.dur)).toBe(Math.sign(withWind.head))
  })
})

describe('pode chover (chance alta, pouca chuva)', () => {
  it('marca o trecho seco na quantidade mas com chance na régua do "Leve a capa"', () => {
    expect(mayRain({ rate: 0, prob: 59 }, 50)).toBe(true)
    expect(mayRain({ rate: 0, prob: 30 }, 50)).toBe(false)
    expect(mayRain({ rate: 0.5, prob: 80 }, 50)).toBe(false) // já tem cor de garoa
  })
})

describe('volta para casa', () => {
  it('sem chuva: só confirma o horário', () => {
    const p = returnPlan(sampleRoute(now / 1000, false), now + 3600e3, 22)
    expect(p.rainy).toBe(false); expect(p.best).toBeNull()
  })
  it('com chuva: procura a primeira saída seca', () => {
    const p = returnPlan(sampleRoute(now / 1000, true), now + 600e3, 22)
    expect(p.rainy).toBe(true)
    expect(p.best === null || p.best >= Date.now()).toBe(true)
  })
})

describe('veredito com radar e alerta do INMET', () => {
  it('previsão seca, mas o radar vê chuva no caminho: avisa', () => {
    const c = { ...ctx(sampleRoute(now / 1000, false)), radarKm: 3.2 }, ev = evaluate(c.route, 'ida', now, 22)
    const v = verdict(ev, c)
    expect(v.level).toBe('warn'); expect(v.title).toMatch(/radar/i); expect(v.sub).toMatch(/km 3/)
  })
  it('previsão seca, mas com alerta de tempestade: não diz "pode ir tranquilo"', () => {
    const c = { ...ctx(sampleRoute(now / 1000, false)), alert: { title: 'Tempestade', end: now + 6 * 3600e3 } }, ev = evaluate(c.route, 'ida', now, 22)
    const v = verdict(ev, c)
    expect(v.level).toBe('warn'); expect(v.title).toMatch(/INMET/)
  })
  it('sem radar nem alerta, continua tranquilo; com chuva prevista, a previsão manda', () => {
    const dry = ctx(sampleRoute(now / 1000, false))
    expect(verdict(evaluate(dry.route, 'ida', now, 22), dry).level).toBe('ok')
    const wet = { ...ctx(), radarKm: 1 }
    expect(verdict(evaluate(wet.route, 'ida', now, 22), wet).title).not.toMatch(/radar/i)
  })
})
