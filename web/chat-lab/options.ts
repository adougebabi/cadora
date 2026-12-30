export const opts = new URLSearchParams(location.search)
const experiment = opts.get('mode') === 'rules'
export const compactCards = experiment && opts.get('cards') !== '0'
export const briefReports = experiment && opts.get('brief') !== '0'
export const groupRecords = experiment && opts.get('process') !== '0'
