import { normalizeCode, isValidCode } from './codes'
import { uid } from './utils'

const STORAGE_KEY = 'rsp.livri.codes'

export interface LivriCode {
  id: string
  code: string
  addedAt: string
}

/**
 * Loads the independent, device-local "Livri" list.
 *
 * Codes kept here never show up on the late-parcels page: the list acts as an
 * exclusion set for the late notices.
 */
export function loadLivriCodes(): LivriCode[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    if (!Array.isArray(raw)) return []

    const seen = new Set<string>()
    const result: LivriCode[] = []
    for (const value of raw) {
      if (!value || typeof value !== 'object') continue
      const item = value as Partial<LivriCode>
      const code = normalizeCode(item.code)
      if (!isValidCode(code) || seen.has(code)) continue
      seen.add(code)
      result.push({
        id: typeof item.id === 'string' && item.id ? item.id : uid('livri'),
        code,
        addedAt:
          typeof item.addedAt === 'string' && !Number.isNaN(Date.parse(item.addedAt))
            ? item.addedAt
            : new Date().toISOString(),
      })
    }
    return result
  } catch {
    return []
  }
}

/** Saves the list locally and notifies any other open RSP tab. */
export function saveLivriCodes(codes: LivriCode[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(codes))
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('rsp.livri'))
}

export function makeLivriCode(code: string, addedAt = new Date().toISOString()): LivriCode {
  return { id: uid('livri'), code: normalizeCode(code), addedAt }
}

export interface LivriMergeResult {
  next: LivriCode[]
  added: number
  duplicates: number
  invalid: number
}

/**
 * Merges a batch of raw codes into Livri, skipping invalid values and codes the
 * list already holds (or that repeat inside the same batch). Used by the paste,
 * file and bookmarklet imports so they all behave the same.
 */
export function mergeLivriCodes(current: LivriCode[], incoming: readonly string[]): LivriMergeResult {
  const existing = new Set(current.map((item) => item.code))
  const batch = new Set<string>()
  const next = [...current]
  let added = 0
  let duplicates = 0
  let invalid = 0

  for (const raw of incoming) {
    const code = normalizeCode(raw)
    if (!isValidCode(code)) {
      invalid += 1
      continue
    }
    if (existing.has(code) || batch.has(code)) {
      duplicates += 1
      continue
    }
    batch.add(code)
    next.push(makeLivriCode(code))
    added += 1
  }

  return { next, added, duplicates, invalid }
}

/**
 * Builds the suddelivery → RSP bookmarklet.
 *
 * suddelivery.net/commands.php sits behind a login and exposes no API, so the
 * app cannot pull it directly (session cookie + CORS). The bookmarklet runs
 * inside the already-authenticated page instead: it reads the table rows whose
 * status says LIVRE, extracts the code cell from each row and opens the Livri
 * page with the codes in `?import=`. The codes are also copied to the
 * clipboard as a fallback for browsers that block the popup.
 */
export function buildLivreBookmarklet(appUrl: string): string {
  const script = [
    'javascript:(()=>{try{',
    'var codes=[],rows=document.querySelectorAll("tr");',
    'var isDate=function(t){return /^\\d{1,4}[-/.]\\d{1,2}[-/.]\\d{1,4}$/.test(t)};',
    'var isCode=function(t){if(!/^[A-Z0-9][A-Z0-9._-]{5,23}$/i.test(t))return false;if(!/\\d/.test(t)||isDate(t))return false;if(/[A-Z]/i.test(t))return true;return /^[1-9]\\d{7,19}$/.test(t)};',
    'var score=function(t){return (/[A-Z]/i.test(t)?3:0)+(t.length>=8?2:0)+(/\\d/.test(t)?1:0)};',
    'for(var i=0;i<rows.length;i++){',
    'var r=rows[i];',
    'if(!/livr[\\u00e9e]/i.test(r.textContent||""))continue;',
    'var cells=r.querySelectorAll("td,th"),best="",bs=0;',
    'for(var j=0;j<cells.length;j++){',
    'var t=(cells[j].textContent||"").trim();',
    'if(!isCode(t))continue;',
    'var s=score(t);',
    'if(s>bs){bs=s;best=t}',
    '}',
    'if(best)codes.push(best.toUpperCase())',
    '}',
    'codes=Array.from(new Set(codes));',
    'if(!codes.length){',
    'var lines=(document.body.innerText||"").split("\\n");',
    'for(var k=0;k<lines.length;k++){',
    'if(!/livr[\\u00e9e]/i.test(lines[k]))continue;',
    'var ps=lines[k].split(/\\s+/);',
    'for(var p=0;p<ps.length;p++){',
    'var u=ps[p].replace(/[^\\w.-]/g,"");',
    'if(isCode(u)){codes.push(u.toUpperCase());break}',
    '}',
    '}',
    'codes=Array.from(new Set(codes));',
    '}',
    "if(!codes.length){alert('Aucun code LIVRE trouve sur cette page.');return}",
    'if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(codes.join(\'\\n\')).catch(function(){})}',
    `window.open('${appUrl}?import='+encodeURIComponent(codes.join(',')),'_blank')`,
    "}catch(e){alert('Erreur : '+e.message)}})()",
  ].join('')
  return script
}
