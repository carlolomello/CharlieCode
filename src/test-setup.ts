import { setEngineLanguage } from './engine/i18n'

// Existing engine assertions cover the Italian translation. Tests that need
// the default English bundle call setEngineLanguage('en') themselves.
setEngineLanguage('it')
