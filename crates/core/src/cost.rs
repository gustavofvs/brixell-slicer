//! Real cost of a print: filament (purge included), electricity, machine
//! wear and the share of failed prints.

use serde::{Deserialize, Serialize};

/// The user's numbers. Defaults are a reasonable start for a Kobra 4 in Brazil
/// and are meant to be replaced in Settings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CostInputs {
    /// R$ per kg for each filament slot used.
    pub price_per_kg: Vec<f64>,
    /// Average power while printing, in watts.
    pub printer_watts: f64,
    /// R$ per kWh.
    pub energy_price_kwh: f64,
    /// What the printer cost, in R$.
    pub printer_price: f64,
    /// Hours the printer is expected to last (with normal part replacements).
    pub printer_lifetime_hours: f64,
    /// Share of prints that fail, from 0 to 1 (0.05 = 5%).
    pub failure_rate: f64,
}

impl Default for CostInputs {
    fn default() -> Self {
        Self {
            price_per_kg: vec![100.0],
            printer_watts: 150.0,
            energy_price_kwh: 0.90,
            printer_price: 3500.0,
            printer_lifetime_hours: 5000.0,
            failure_rate: 0.05,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CostBreakdown {
    pub filament: f64,
    pub energy: f64,
    pub machine_wear: f64,
    /// Extra to cover failed prints that have to be redone.
    pub failures: f64,
    /// Sum of all parts: the least the piece can sell for without losing money,
    /// before marketplace fees.
    pub total: f64,
}

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum CostError {
    #[error("{0} cannot be negative")]
    Negative(&'static str),
    #[error("failure rate must be from 0 to less than 1")]
    FailureRate,
    #[error("printer lifetime must be more than zero hours")]
    Lifetime,
}

/// True for finite values of zero or more (NaN fails).
fn non_negative(v: f64) -> bool {
    v.is_finite() && v >= 0.0
}

fn round_cents(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// Computes the cost of one print from its grams per slot and time.
pub fn compute(
    grams_per_filament: &[f64],
    print_seconds: u64,
    inputs: &CostInputs,
) -> Result<CostBreakdown, CostError> {
    for (name, v) in [
        ("printer_watts", inputs.printer_watts),
        ("energy_price_kwh", inputs.energy_price_kwh),
        ("printer_price", inputs.printer_price),
    ] {
        if !non_negative(v) {
            return Err(CostError::Negative(name));
        }
    }
    if inputs.price_per_kg.iter().any(|p| !non_negative(*p))
        || grams_per_filament.iter().any(|g| !non_negative(*g))
    {
        return Err(CostError::Negative("filament"));
    }
    if !(0.0..1.0).contains(&inputs.failure_rate) {
        return Err(CostError::FailureRate);
    }
    if !(inputs.printer_lifetime_hours.is_finite() && inputs.printer_lifetime_hours > 0.0) {
        return Err(CostError::Lifetime);
    }

    let hours = print_seconds as f64 / 3600.0;
    let last_price = inputs.price_per_kg.last().copied().unwrap_or(0.0);
    let filament: f64 = grams_per_filament
        .iter()
        .enumerate()
        .map(|(i, g)| g / 1000.0 * inputs.price_per_kg.get(i).copied().unwrap_or(last_price))
        .sum();
    let energy = inputs.printer_watts / 1000.0 * hours * inputs.energy_price_kwh;
    let machine_wear = inputs.printer_price / inputs.printer_lifetime_hours * hours;
    let base = filament + energy + machine_wear;
    // With a failure rate f, on average 1/(1-f) prints are needed per good one.
    let failures = base * (1.0 / (1.0 - inputs.failure_rate) - 1.0);

    Ok(CostBreakdown {
        filament: round_cents(filament),
        energy: round_cents(energy),
        machine_wear: round_cents(machine_wear),
        failures: round_cents(failures),
        total: round_cents(base + failures),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use approx::assert_relative_eq;

    #[test]
    fn adds_every_part() {
        let inputs = CostInputs {
            price_per_kg: vec![100.0, 150.0],
            printer_watts: 200.0,
            energy_price_kwh: 1.0,
            printer_price: 4000.0,
            printer_lifetime_hours: 4000.0,
            failure_rate: 0.2,
        };
        // 50 g at R$100/kg + 10 g at R$150/kg = 5 + 1.5; 2 h.
        let c = compute(&[50.0, 10.0], 7200, &inputs).unwrap();
        assert_relative_eq!(c.filament, 6.5);
        assert_relative_eq!(c.energy, 0.4);
        assert_relative_eq!(c.machine_wear, 2.0);
        // base 8.9, failures 8.9 * 0.25 = 2.225
        assert_relative_eq!(c.failures, 2.23);
        assert_relative_eq!(c.total, 11.13);
    }

    #[test]
    fn extra_slots_use_the_last_price() {
        let inputs = CostInputs {
            price_per_kg: vec![100.0],
            failure_rate: 0.0,
            printer_watts: 0.0,
            printer_price: 0.0,
            ..Default::default()
        };
        let c = compute(&[10.0, 10.0], 0, &inputs).unwrap();
        assert_relative_eq!(c.total, 2.0);
    }

    #[test]
    fn rejects_bad_inputs() {
        let bad = |f: fn(&mut CostInputs)| {
            let mut i = CostInputs::default();
            f(&mut i);
            compute(&[1.0], 60, &i).unwrap_err()
        };
        assert_eq!(bad(|i| i.failure_rate = 1.0), CostError::FailureRate);
        assert_eq!(bad(|i| i.printer_lifetime_hours = 0.0), CostError::Lifetime);
        assert!(matches!(
            bad(|i| i.energy_price_kwh = -1.0),
            CostError::Negative(_)
        ));
        assert!(matches!(
            bad(|i| i.price_per_kg = vec![f64::NAN]),
            CostError::Negative(_)
        ));
    }
}
