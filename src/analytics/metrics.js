/**
 * Regression accuracy metrics utility for EVora energy prediction evaluation.
 */

function roundTo(value, decimals = 4) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Compute MAE (kWh), MAPE (%), and coefficient of determination (R^2)
 * between paired actual and predicted arrays.
 *
 * @param {number[]} actuals
 * @param {number[]} predicted
 * @returns {{ mae_kwh: number, mape_percent: number, r2: number }}
 */
export function computeRegressionMetrics(actuals, predicted) {
  if (!Array.isArray(actuals) || !Array.isArray(predicted)) {
    throw new TypeError("actuals and predicted must be arrays.");
  }
  if (actuals.length !== predicted.length) {
    throw new RangeError("actuals and predicted arrays must have the same length.");
  }
  if (actuals.length === 0) {
    return { mae_kwh: 0, mape_percent: 0, r2: 0 };
  }

  let absErrSum = 0;
  let pctErrSum = 0;
  let pctCount = 0;
  let actualSum = 0;
  let validCount = 0;

  for (let i = 0; i < actuals.length; i += 1) {
    const y = Number(actuals[i]);
    const yHat = Number(predicted[i]);
    if (!Number.isFinite(y) || !Number.isFinite(yHat)) continue;

    absErrSum += Math.abs(yHat - y);
    actualSum += y;
    validCount += 1;

    if (Math.abs(y) > 1e-9) {
      pctErrSum += Math.abs(yHat - y) / Math.abs(y);
      pctCount += 1;
    }
  }

  if (validCount === 0) {
    return { mae_kwh: 0, mape_percent: 0, r2: 0 };
  }

  const meanActual = actualSum / validCount;
  let ssRes = 0;
  let ssTot = 0;

  for (let i = 0; i < actuals.length; i += 1) {
    const y = Number(actuals[i]);
    const yHat = Number(predicted[i]);
    if (!Number.isFinite(y) || !Number.isFinite(yHat)) continue;

    ssRes += (y - yHat) ** 2;
    ssTot += (y - meanActual) ** 2;
  }

  const mae = absErrSum / validCount;
  const mape = pctCount > 0 ? (pctErrSum / pctCount) * 100 : 0;
  const r2 = ssTot > 1e-12 ? 1 - ssRes / ssTot : ssRes <= 1e-12 ? 1 : 0;

  return {
    mae_kwh: roundTo(mae, 4),
    mape_percent: roundTo(mape, 2),
    r2: roundTo(r2, 4),
  };
}
