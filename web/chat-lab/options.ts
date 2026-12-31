export const opts = new URLSearchParams(location.search)
export const pmReading = opts.get('scene') === 'pm-reading' && opts.get('chat') === 'pm'
export const pmReadingMode =
  opts.get('mode') === 'rules' ? 'full' : pmReading && opts.get('mode') === 'style' ? 'text' : undefined
const experiment = pmReading || opts.get('mode') === 'rules'
export const compactCards = experiment && opts.get('cards') !== '0'
export const briefReports = experiment && opts.get('brief') !== '0'
export const groupRecords = experiment && opts.get('process') !== '0'
