import { inpTarget, inpTargetPattern } from '../lib/signals'
import {
  onCLS,
  onFCP,
  onINP,
  onLCP,
  onTTFB,
  type MetricWithAttribution,
} from 'web-vitals/attribution'

// Send complete, numbered snapshots. Never serialize attribution objects:
// they can contain DOM nodes, selectors, script names and resource URLs.
export function observeVitals(
  send: (snapshot: Record<string, unknown>) => false | void,
  block?: string,
) {
  const values: Record<string, unknown> = {}
  let seq = 0
  let dirty = false
  let timer: number | undefined
  function flush() {
    if (!dirty) return
    window.clearTimeout(timer)
    timer = undefined
    // Keep a single current snapshot while a visible page awaits its verdict.
    dirty = send({ kind: 'vitals', seq: ++seq, ...values }) === false
  }
  function record(metric: MetricWithAttribution) {
    if (metric.navigationType === 'back-forward-cache' || metric.value < 0)
      return
    values[metric.name] = metric.value
    if (metric.name === 'LCP') {
      const a = metric.attribution
      values.lcpParts = [
        a.timeToFirstByte,
        a.resourceLoadDelay,
        a.resourceLoadDuration,
        a.elementRenderDelay,
      ]
    }
    if (metric.name === 'INP') {
      const a = metric.attribution
      // The browser can supply a raw targetSelector when no node is available.
      const target = a.interactionTarget
      values.inpTarget = target && inpTargetPattern.test(target) ? target : undefined
      values.inpParts = [
        a.inputDelay,
        a.processingDuration,
        a.presentationDelay,
      ]
    }
    dirty = true
    timer ??= window.setTimeout(flush, 1000)
  }
  onCLS(record)
  onINP(record, {
    generateTarget: (node) => node instanceof Element ? inpTarget(node, block) : '',
  })
  onLCP(record)
  onFCP(record)
  onTTFB(record)
  // Web Vitals finalizes the individual metrics during the capture phase.
  function onHidden() {
    if (document.hidden) flush()
  }
  document.addEventListener('visibilitychange', onHidden)
  addEventListener('pagehide', onHidden)
  return () => {
    if (timer === undefined) flush()
  }
}
