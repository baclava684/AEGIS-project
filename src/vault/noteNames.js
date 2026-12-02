import crypto from 'node:crypto';

// Une convention unique et stable par identifiant, utilisée par le pipeline et la sync.
// Les chemins déjà indexés restent inchangés afin de préserver les notes existantes.
function idSuffix(id) {
  return crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 12);
}

export function forecastNoteName(forecast) {
  return `FC--${forecast.issued_at.slice(0, 10)}--${forecast.ticker}--${idSuffix(forecast.id)}`;
}

export function recommendationNoteName(recommendation) {
  return `RECO--${recommendation.created.slice(0, 10)}--${recommendation.ticker}--${idSuffix(recommendation.id)}`;
}
