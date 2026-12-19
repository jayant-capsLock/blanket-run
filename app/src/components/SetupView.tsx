import { useMemo, useState } from 'react';
import { client } from '../api';
import type { Bootstrap } from '../types';
import { Icon, Magnetic, ProgressButton } from './ui';
import { PinPicker } from './PinPicker';

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

type Pin = { lat: number; lng: number } | null;

export function SetupView({
  data,
  editing,
  notify,
  onDone,
  onCancel,
  onSignOut,
}: {
  data: Bootstrap;
  editing: boolean;
  notify: (message: string, tone?: 'info' | 'good' | 'warn' | 'bad') => void;
  onDone: () => Promise<void> | void;
  onCancel?: () => void;
  onSignOut: () => void;
}) {
  const me = data.me;
  const role = me.role === 'shelter' ? 'shelter' : 'keeper';
  const existingPoint = useMemo(
    () => (role === 'keeper' && me.pointId ? data.points.find((p) => p.pointId === me.pointId) : undefined),
    [data.points, me.pointId, role],
  );

  const [title, setTitle] = useState(
    role === 'keeper' ? (existingPoint?.name ?? '') : (me.shelterName ?? ''),
  );
  const [area, setArea] = useState(
    role === 'keeper' ? (existingPoint?.area ?? me.area ?? '') : (me.area ?? ''),
  );
  const [address, setAddress] = useState(
    role === 'keeper' ? (existingPoint?.address ?? '') : (me.address ?? ''),
  );
  const [openHours, setOpenHours] = useState(existingPoint?.openHours ?? '');
  const [phone, setPhone] = useState(me.phone ?? '');
  const [pin, setPin] = useState<Pin>(() => {
    if (role === 'keeper' && existingPoint) return { lat: existingPoint.lat, lng: existingPoint.lng };
    if (role === 'shelter' && typeof me.lat === 'number' && typeof me.lng === 'number') return { lat: me.lat, lng: me.lng };
    return null;
  });
  const [locating, setLocating] = useState(false);
  const [locMsg, setLocMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function locate() {
    setError(null);
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setLocMsg('This browser has no location support — tap the map to place your pin instead.');
      return;
    }
    setLocating(true);
    setLocMsg(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const p = { lat: round5(pos.coords.latitude), lng: round5(pos.coords.longitude) };
        setPin(p);
        const acc = Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null;
        setLocMsg(`Pinned from your browser location${acc ? ` (±${acc} m)` : ''}. Drag the pin to fine-tune.`);
      },
      (err) => {
        setLocating(false);
        setLocMsg(
          err.code === 1
            ? 'Location permission was denied — tap the map to place your pin instead.'
            : 'Could not get a location fix — tap the map to place your pin instead.',
        );
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 },
    );
  }

  async function submit(): Promise<boolean> {
    setError(null);
    const cleanTitle = title.trim();
    if (cleanTitle.length < 2) {
      setError(role === 'keeper' ? 'Give your collection point a name.' : 'Enter your shelter’s name.');
      return false;
    }
    if (area.trim().length < 2) {
      setError('Tell people the area or neighbourhood.');
      return false;
    }
    if (role === 'keeper' && openHours.trim().length < 2) {
      setError('Add your open hours, e.g. 8 AM – 10 PM.');
      return false;
    }
    if (!pin) {
      setError('Place your pin on the map — or tap “Use my location” — so people can find you.');
      return false;
    }
    try {
      await client.setup({
        ...(role === 'keeper'
          ? { pointName: cleanTitle, openHours: openHours.trim() }
          : { shelterName: cleanTitle }),
        area: area.trim(),
        ...(address.trim() ? { address: address.trim() } : {}),
        lat: pin.lat,
        lng: pin.lng,
        ...(phone.trim() ? { phone: phone.trim() } : {}),
      });
      notify(
        editing
          ? role === 'keeper'
            ? 'Collection point updated.'
            : 'Shelter details updated.'
          : role === 'keeper'
            ? 'Collection point set up — it is on the map now.'
            : 'Shelter set up — post what you need tonight.',
        'good',
      );
      await onDone();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your place.');
      return false;
    }
  }

  const noun = role === 'keeper' ? 'collection point' : 'shelter';
  const heading = editing
    ? role === 'keeper'
      ? 'Edit your collection point'
      : 'Edit your shelter'
    : role === 'keeper'
      ? 'Set up your collection point'
      : 'Set up your shelter';

  return (
    <div className="login setup-screen">
      <div className="setup-top">
        <div className="login-brand">
          <span className="logo big">
            <img className="logo-img" src="/logo.png" alt="" />
          </span>
          Blanket <span className="brand-run">Run</span>
        </div>
        <div className="row gap-8">
          {editing && onCancel ? (
            <button type="button" className="btn ghost sm auto" onClick={onCancel}>
              <Icon name="back" size={16} /> Back
            </button>
          ) : (
            <button type="button" className="btn ghost sm auto" onClick={onSignOut}>
              Sign out
            </button>
          )}
        </div>
      </div>

      <span className="setup-badge">
        <Icon name={role === 'keeper' ? 'box' : 'home'} size={15} />
        {role === 'keeper' ? 'Collection-point keeper' : 'Shelter coordinator'} · {me.name}
      </span>
      <h1>{heading}</h1>
      <p className="lead">
        {role === 'keeper'
          ? 'Volunteers will claim pickups from this point and donors will see it on the public map. Use your real location so the road routes make sense.'
          : 'Shelter requests are pinned to this location so volunteers and donors can find you. Use your real location so routes and nearby points make sense.'}
      </p>

      <form
        className="setup-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          form.querySelector<HTMLButtonElement>('button.progress-btn')?.click();
        }}
      >
        <section className="panel">
          <label className="field">
            <span className="lbl">{role === 'keeper' ? 'Collection point name' : 'Shelter name'}</span>
            <input
              className="inp"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={role === 'keeper' ? 'e.g. Saket Community Drop Box' : 'e.g. Okhla Night Shelter'}
              maxLength={80}
              required
            />
          </label>
          <label className="field">
            <span className="lbl">Area / neighbourhood</span>
            <input
              className="inp"
              type="text"
              value={area}
              onChange={(e) => setArea(e.target.value)}
              placeholder="e.g. Saket, South Delhi"
              maxLength={60}
              required
            />
          </label>
          <label className="field">
            <span className="lbl">
              Address / landmark <span className="opt-tag">optional</span>
            </span>
            <input
              className="inp"
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="e.g. Near Saket Metro Gate 2"
              maxLength={140}
            />
          </label>
          {role === 'keeper' ? (
            <label className="field">
              <span className="lbl">Open hours</span>
              <input
                className="inp"
                type="text"
                value={openHours}
                onChange={(e) => setOpenHours(e.target.value)}
                placeholder="e.g. 8 AM – 10 PM or Open 24 hours"
                maxLength={60}
                required
              />
            </label>
          ) : null}
          <label className="field">
            <span className="lbl">
              Contact phone <span className="opt-tag">optional</span>
            </span>
            <input
              className="inp"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 …"
              maxLength={24}
            />
          </label>
        </section>

        <section className="panel">
          <div>
            <div className="lbl">
              {role === 'keeper' ? 'Where is your collection point?' : 'Where is your shelter?'}
            </div>
            <p className="note">Tap the map to place the pin, drag it to adjust, or use your browser’s location.</p>
          </div>
          <PinPicker
            value={pin}
            onChange={(pos) => setPin({ lat: round5(pos.lat), lng: round5(pos.lng) })}
            ariaLabel={`Map to place your ${noun} pin`}
          />
          <div className="pin-status">
            {pin ? (
              <span className="pin-ok">
                <Icon name="check" size={15} /> Pin set at {pin.lat.toFixed(5)}, {pin.lng.toFixed(5)}
              </span>
            ) : (
              <span className="pin-none">
                <Icon name="pin" size={15} /> No pin yet — tap the map or use your location.
              </span>
            )}
          </div>
          <Magnetic block>
            <button type="button" className="btn outline locate-btn" onClick={locate} disabled={locating}>
              <Icon name="locate" size={18} />
              {locating ? 'Finding your location…' : pin ? 'Use my location instead' : 'Use my location'}
            </button>
          </Magnetic>
          {locMsg ? (
            <p className="form-note" role="status">
              {locMsg}
            </p>
          ) : null}
        </section>

        {error ? (
          <div className="form-err" role="alert">
            <Icon name="alert" size={16} />
            <span>{error}</span>
          </div>
        ) : null}

        <Magnetic block>
          <ProgressButton onClick={submit} loadingLabel="Saving…" successLabel={editing ? 'Saved' : 'You’re on the map'}>
            {editing ? 'Save changes' : role === 'keeper' ? 'Create collection point' : 'Create shelter'}
          </ProgressButton>
        </Magnetic>
        <p className="form-note center">
          {role === 'keeper'
            ? 'You can edit these details later from the account menu.'
            : 'You can edit these details later from the account menu.'}
        </p>
      </form>
    </div>
  );
}
