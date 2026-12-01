# A/B experiments

> Variants, goals, Bayesian results, bandits and roll-out.

An experiment splits a share of devices between a control and treatments that set parameter values. Devices
stay in their variant. Reading an experiment parameter reports an **exposure**; a goal event you log
(`logEvent("purchase")`) from an exposed device is a **conversion**. Results show conversion rate, probability to
beat control and a lift interval. **Bandit** mode shifts traffic towards the winner hourly (5% floor per variant).
**Roll out** makes the winning values the defaults and publishes.
