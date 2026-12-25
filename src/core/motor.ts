// V5 Smart Motor model. Constants fit VEX's published 11 W curve for the 100 rpm cartridge:
// 2.1 N*m at the 2.5 A limit, about 11 W peak, about 110 % of rated speed with no load.
export type Cartridge = 100 | 200 | 600;
export type MotorMode = 'coast' | 'brake' | 'hold' | 'voltage' | 'velocity' | 'position';
export interface MotorSpec { cartridge: Cartridge; half?: boolean } // half = 5.5 W motor
const KT = 0.84, KE = 1.04, R = 2.6, FRICTION = 0.10;
/** Torque at the motor's output for each volt beyond its back-EMF, N·m. */
export const stallPerVolt = (rated: number, half: boolean) => ((KT * (half ? 0.5 : 1)) / R) * (100 / rated);

export class V5Motor {
  mode: MotorMode = 'coast';
  target = 0;            // mV, rpm or degrees depending on mode
  velLimit = 200;        // rpm, for position mode
  currentLimit = 2.5;    // A
  temp = 25;             // C
  volts = 0; current = 0; torque = 0;
  pos = 0;               // output shaft, rad
  vel = 0;               // output shaft, rad/s
  private integ = 0; private holdAt: number | null = null;
  readonly g: number;    // speed-up relative to the 100 rpm cartridge
  readonly s: number;
  constructor(readonly spec: MotorSpec) { this.g = (spec.half ? 200 : spec.cartridge) / 100; this.s = spec.half ? 0.5 : 1; }
  get ratedRpm() { return this.spec.half ? 200 : this.spec.cartridge; }
  get rpm() { return (this.vel * 60) / (2 * Math.PI); }
  /** Rotor and gear inertia seen at the output shaft (estimate). */
  get inertia() { return (2.6e-3 * this.s) / (this.g * this.g); }

  command(mode: MotorMode, target = 0, velLimit: number = this.ratedRpm) {
    if (mode !== this.mode) { this.integ = 0; this.holdAt = null; }
    this.mode = mode; this.target = target; this.velLimit = Math.abs(velLimit);
  }
  /** Firmware loop, called every 10 ms like the real motor. */
  control() {
    const velLoop = (rpm: number) => {
      const err = rpm - this.rpm, k = 200 / this.ratedRpm;
      this.integ = Math.max(-4, Math.min(4, this.integ + err * k * 0.0025));
      return (rpm / this.ratedRpm) * 10.8 + err * k * 0.09 + this.integ;
    };
    const posLoop = (deg: number, lim: number) => {
      const err = deg - (this.pos * 180) / Math.PI;
      if (Math.abs(err) < 0.3) this.integ *= 0.9;
      return velLoop(Math.max(-lim, Math.min(lim, err * 4)));
    };
    if (this.mode === 'voltage') this.volts = this.target / 1000;
    else if (this.mode === 'velocity') this.volts = this.target === 0 && Math.abs(this.rpm) < 1 ? 0 : velLoop(this.target);
    else if (this.mode === 'position') this.volts = posLoop(this.target, this.velLimit);
    else if (this.mode === 'hold') { this.holdAt ??= (this.pos * 180) / Math.PI; this.volts = posLoop(this.holdAt, this.ratedRpm); }
    else this.volts = 0;
    this.volts = Math.max(-12, Math.min(12, this.volts));
  }
  /** Output torque at the current speed. */
  drive(battery: number, dt: number) {
    const lim = Math.min(this.currentLimit, this.tempLimit()) * this.s, r = R / this.s;
    const v = Math.max(-battery, Math.min(battery, this.volts));
    const kt = KT / this.g, ke = KE / this.g;
    this.current = this.mode === 'coast' ? 0 : Math.max(-lim, Math.min(lim, (v - ke * this.vel) / r));
    const fr = (FRICTION * kt * this.s) * Math.tanh(this.vel * this.g * 2);
    this.torque = kt * this.current - fr;
    this.temp += dt * ((this.current * this.current * r) / 95 - (this.temp - 25) / 900); // slow heating (estimate)
    return this.torque;
  }
  private tempLimit() { const t = this.temp; return t < 55 ? 2.5 : t < 60 ? 1.25 : t < 65 ? 0.625 : t < 70 ? 0.3 : 0; }
}

export class Battery {
  charge = 1; volts = 12.8;
  constructor(public internalR = 0.06) {}
  update(motors: Iterable<V5Motor>, dt: number) {
    let i = 0.3;
    for (const m of motors) i += Math.abs(m.current * m.volts) / 12;
    this.charge = Math.max(0, this.charge - (i * dt) / (1.1 * 3600));
    this.volts = 12.0 + 0.9 * this.charge - i * this.internalR;
    return Math.min(12, this.volts);
  }
}
