// UI half of Rosetta Inlet: the Inlet screen. A plain script in AMD shape,
// written without a build step so the extension installs as it is.
//
// The screen lists the Inlet connections (source -> Studio connection) and
// has three parts: a form to set up a connection (pick a source, fill in its
// form, test it, pick the streams and how each one syncs, pick the
// destination), the connection's page (sync now, stop, the streams with
// their saved cursor, the history of syncs with their logs), and the live
// progress of a running sync.

window.rosettaStudio.define('rosetta-studio.inlet', ['react', '@mui/material', '@rosetta/studio-api'], (React, Mui, studio) => {
  const h = React.createElement;
  const { useState, useEffect, useMemo, useCallback, useRef } = React;
  let api;

  const call = (channel, ...args) => api.ipc.invoke(channel, ...args);
  const messageOf = (error) => String((error && error.message) || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

  // Listens to an event of the main half while the component is mounted.
  const useEvent = (channel, listener) => {
    const ref = useRef(listener);
    ref.current = listener;
    useEffect(() => {
      const subscription = api.ipc.on(channel, (payload) => ref.current(payload));
      return () => subscription.dispose();
    }, [channel]);
  };

  // The Rosetta Inlet mark: streams flowing through the mouth of a bay into
  // the data it holds. The same drawing as assets/inlet-mark.svg.
  const RING = 'M21.45 19.79 A19 19 0 1 1 21.45 44.21';
  const SIDE_STREAMS = 'M6 19.5L13.5 25.5M6 44.5L13.5 38.5';
  const MAIN_STREAM = 'M4 32H22.5';

  // One colour, for the sidebar: Studio's primary colour like the other
  // sidebar icons, so it follows light and dark. The mark fills its whole
  // box, so it is drawn at 22px where the padded built-in icons use 24px.
  const InletIcon = (props) =>
    h(
      Mui.SvgIcon,
      { color: 'primary', viewBox: '0 0 64 64', ...props, sx: { fontSize: 22, ...(props && props.sx) } },
      h('path', { d: RING, fill: 'none', stroke: 'currentColor', strokeWidth: 10, strokeLinecap: 'round' }),
      h('path', { d: SIDE_STREAMS, fill: 'none', stroke: 'currentColor', strokeWidth: 5.5, strokeLinecap: 'round' }),
      h('path', { d: MAIN_STREAM, fill: 'none', stroke: 'currentColor', strokeWidth: 6, strokeLinecap: 'round' }),
      h('circle', { cx: 36, cy: 32, r: 6.5, fill: 'currentColor' }),
    );

  // Full colour, for the Home card and the Inlet screen's header.
  const InletLogo = (props) =>
    h(
      Mui.SvgIcon,
      { viewBox: '0 0 64 64', ...props },
      h('defs', null, h('linearGradient', { id: 'rosetta-inlet-ring', x1: '0.2', y1: '0', x2: '0.8', y2: '1' }, h('stop', { offset: '0', stopColor: '#FF9A3C' }), h('stop', { offset: '1', stopColor: '#E5481F' }))),
      h('path', { d: RING, fill: 'none', stroke: 'url(#rosetta-inlet-ring)', strokeWidth: 10, strokeLinecap: 'round' }),
      h('path', { d: SIDE_STREAMS, fill: 'none', stroke: '#3E73C4', strokeWidth: 5.5, strokeLinecap: 'round' }),
      h('path', { d: MAIN_STREAM, fill: 'none', stroke: '#1E3A6B', strokeWidth: 6, strokeLinecap: 'round' }),
      h('circle', { cx: 36, cy: 32, r: 6.5, fill: '#1E3A6B' }),
    );

  const STATUS_COLOR = { succeeded: 'success', failed: 'error', cancelled: 'warning', running: 'info' };
  const SYNC_MODE_LABEL = {
    'full_refresh:overwrite': 'Full refresh, replace the table',
    'full_refresh:append': 'Full refresh, append',
    'incremental:append': 'Incremental, append',
    'incremental:append_dedup': 'Incremental, latest row per key',
  };

  const streamKey = (s) => (s.namespace ? `${s.namespace}.${s.name}` : s.name);
  const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString() : '');
  const fmtDuration = (ms) => (ms === undefined || ms === null ? '' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

  // ---------------------------------------------------------------- spec form

  const propertiesOf = (schema) =>
    Object.entries(schema.properties || {}).sort(([, a], [, b]) => (a.order === undefined ? 99 : a.order) - (b.order === undefined ? 99 : b.order));

  const Field = ({ name, schema, value, required, onChange, studioConnections, path }) => {
    const label = `${schema.title || name}${required ? ' *' : ''}`;
    const helperText = schema.description;
    const testId = `inlet-field-${path}`;
    if (schema['x-inlet-widget'] === 'studio-connection') {
      const types = schema['x-inlet-connection-types'];
      const options = studioConnections.filter((c) => !types || types.includes(c.type));
      return h(
        Mui.TextField,
        { select: true, size: 'small', fullWidth: true, label, helperText, value: value || '', onChange: (e) => onChange(e.target.value || undefined), inputProps: { 'data-testid': testId } },
        h(Mui.MenuItem, { value: '' }, h('em', null, 'None')),
        ...options.map((c) => h(Mui.MenuItem, { key: c.id, value: c.id }, `${c.name} (${c.type})`)),
      );
    }
    if (schema.oneOf) {
      const constKey = Object.keys((schema.oneOf[0] && schema.oneOf[0].properties) || {}).find((k) => schema.oneOf[0].properties[k].const !== undefined);
      const current = schema.oneOf.find((o) => value && o.properties && o.properties[constKey] && value[constKey] === o.properties[constKey].const) || schema.oneOf[0];
      return h(
        Mui.Box,
        { sx: { border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5 } },
        h(
          Mui.TextField,
          {
            select: true,
            size: 'small',
            fullWidth: true,
            label,
            helperText,
            value: schema.oneOf.indexOf(current),
            onChange: (e) => {
              const option = schema.oneOf[Number(e.target.value)];
              onChange(constKey ? { [constKey]: option.properties[constKey].const } : {});
            },
          },
          ...schema.oneOf.map((o, i) => h(Mui.MenuItem, { key: i, value: i }, o.title || `Option ${i + 1}`)),
        ),
        // The option's constant is kept with whatever is typed, so an option
        // left at the first one shown is saved as that option.
        h(Mui.Box, { sx: { mt: 1.5 } }, h(SpecForm, { schema: { ...current, type: 'object' }, value: value || {}, onChange: (v) => onChange(constKey ? { ...v, [constKey]: current.properties[constKey].const } : v), studioConnections, path, hideConst: true })),
      );
    }
    const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== 'null') : schema.type;
    if (type === 'boolean') {
      return h(
        Mui.Box,
        null,
        h(Mui.FormControlLabel, { control: h(Mui.Switch, { checked: value === undefined ? !!schema.default : !!value, onChange: (e) => onChange(e.target.checked), inputProps: { 'data-testid': testId } }), label: schema.title || name }),
        helperText ? h(Mui.FormHelperText, null, helperText) : null,
      );
    }
    if (schema.enum) {
      return h(
        Mui.TextField,
        { select: true, size: 'small', fullWidth: true, label, helperText, value: value === undefined ? schema.default || '' : value, onChange: (e) => onChange(e.target.value), inputProps: { 'data-testid': testId } },
        ...schema.enum.map((v) => h(Mui.MenuItem, { key: v, value: v }, String(v))),
      );
    }
    if (type === 'array' && schema.items && schema.items.type === 'object') {
      return h(ObjectListField, { label, helperText, schema, value, onChange, studioConnections, path });
    }
    if (type === 'array') {
      return h(CommaListField, { label, helperText, value, onChange, testId });
    }
    if (type === 'object') {
      return h(Mui.Box, { sx: { pl: 1 } }, h(Mui.Typography, { variant: 'subtitle2' }, label), h(SpecForm, { schema, value: value || {}, onChange, studioConnections, path }));
    }
    const numeric = type === 'integer' || type === 'number';
    return h(Mui.TextField, {
      size: 'small',
      fullWidth: true,
      label,
      helperText,
      // A long secret (a key file) is a text area whose letters are hidden,
      // as a text area cannot be a password box.
      type: schema.secret && !schema.multiline ? 'password' : numeric ? 'number' : 'text',
      multiline: !!schema.multiline,
      ...(schema.multiline ? (schema.secret ? { rows: 4 } : { minRows: 3, maxRows: 12 }) : {}),
      placeholder: schema.examples ? String(schema.examples[0]) : schema.default !== undefined ? String(schema.default) : undefined,
      value: value === undefined || value === null ? '' : String(value),
      onChange: (e) => {
        const raw = e.target.value;
        if (raw === '') onChange(undefined);
        else onChange(numeric ? Number(raw) : raw);
      },
      inputProps: { 'data-testid': testId, ...(schema.secret && schema.multiline ? { spellCheck: false, autoComplete: 'off' } : {}) },
      // Studio's theme gives inputs a fixed height; a text area grows to its rows.
      sx: schema.multiline ? { '& .MuiInputBase-root': { height: 'auto', alignItems: 'flex-start' }, ...(schema.secret ? { '& textarea': { WebkitTextSecurity: 'disc', fontFamily: 'monospace' } } : {}) } : undefined,
    });
  };

  // A list of words typed with commas. The text is kept as typed, so a comma
  // just typed stays in the box; the list is what the text says.
  const splitList = (text) => text.split(',').map((s) => s.trim()).filter(Boolean);
  const CommaListField = ({ label, helperText, value, onChange, testId }) => {
    const list = Array.isArray(value) ? value : [];
    const [text, setText] = useState(list.join(', '));
    // Follow a value changed from outside (a connection opened for editing).
    useEffect(() => {
      if (splitList(text).join('\u0000') !== list.join('\u0000')) setText(list.join(', '));
    }, [list.join('\u0000')]); // eslint-disable-line react-hooks/exhaustive-deps
    return h(Mui.TextField, {
      size: 'small',
      fullWidth: true,
      label,
      helperText: `${helperText ? `${helperText} ` : ''}Separate with commas.`,
      value: text,
      onChange: (e) => {
        setText(e.target.value);
        onChange(splitList(e.target.value));
      },
      inputProps: { 'data-testid': testId },
    });
  };

  // A list of small forms (the file groups of a files source, for example):
  // each item is the form of schema.items, with Add and Remove.
  const ObjectListField = ({ label, helperText, schema, value, onChange, studioConnections, path }) => {
    const items = Array.isArray(value) ? value : [];
    const noun = (schema.items && schema.items.title) || 'item';
    const setItem = (i, v) => onChange(items.map((item, j) => (j === i ? v : item)));
    return h(
      Mui.Box,
      null,
      h(Mui.Typography, { variant: 'subtitle2' }, label),
      helperText ? h(Mui.FormHelperText, { sx: { mt: 0, mb: 1 } }, helperText) : null,
      h(
        Mui.Stack,
        { spacing: 1.5 },
        ...items.map((item, i) =>
          h(
            Mui.Box,
            { key: i, sx: { border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5 }, 'data-testid': `inlet-field-${path}-${i}` },
            h(
              Mui.Stack,
              { direction: 'row', alignItems: 'center', justifyContent: 'space-between', sx: { mb: 1 } },
              h(Mui.Typography, { variant: 'body2', color: 'text.secondary' }, `${noun} ${i + 1}`),
              h(Mui.Button, { size: 'small', color: 'inherit', onClick: () => onChange(items.filter((_, j) => j !== i)) }, 'Remove'),
            ),
            h(SpecForm, { schema: { ...schema.items, type: 'object' }, value: item || {}, onChange: (v) => setItem(i, v), studioConnections, path: `${path}.${i}` }),
          ),
        ),
        h(Mui.Box, null, h(Mui.Button, { size: 'small', variant: 'outlined', 'data-testid': `inlet-field-${path}-add`, onClick: () => onChange([...items, {}]) }, `Add ${noun.toLowerCase()}`)),
      ),
    );
  };

  const SpecForm = ({ schema, value, onChange, studioConnections, path = '', hideConst }) =>
    h(
      Mui.Stack,
      { spacing: 2 },
      ...propertiesOf(schema)
        .filter(([, p]) => !(hideConst && p.const !== undefined) && !p.hidden)
        .map(([name, p]) =>
          h(Field, {
            key: name,
            name,
            schema: p,
            path: path ? `${path}.${name}` : name,
            required: (schema.required || []).includes(name),
            value: value ? value[name] : undefined,
            studioConnections,
            onChange: (v) => {
              const next = { ...(value || {}) };
              if (v === undefined) delete next[name];
              else next[name] = v;
              onChange(next);
            },
          }),
        ),
    );

  // ------------------------------------------------------------- streams step

  const syncChoices = (stream) => {
    const out = [];
    const pkKnown = stream.sourceDefinedPrimaryKey && stream.sourceDefinedPrimaryKey.length;
    out.push('full_refresh:overwrite', 'full_refresh:append');
    if (stream.supportedSyncModes.includes('incremental')) {
      out.push('incremental:append');
      out.push('incremental:append_dedup');
    }
    return out.map((v) => ({ value: v, label: SYNC_MODE_LABEL[v] + (v.endsWith('dedup') && !pkKnown ? ' (pick a key)' : '') }));
  };

  const StreamsTable = ({ catalog, configured, onChange }) => {
    const byKey = new Map(configured.streams.map((c) => [streamKey(c.stream), c]));
    const update = (stream, patch) => {
      const key = streamKey(stream);
      const existing = byKey.get(key);
      const streams = existing
        ? configured.streams.map((c) => (streamKey(c.stream) === key ? { ...c, ...patch } : c))
        : [...configured.streams, { stream, syncMode: 'full_refresh', destinationSyncMode: 'overwrite', cursorField: [], primaryKey: stream.sourceDefinedPrimaryKey || [], ...patch }];
      onChange({ streams });
    };
    const toggle = (stream, on) => {
      if (on) update(stream, {});
      else onChange({ streams: configured.streams.filter((c) => streamKey(c.stream) !== streamKey(stream)) });
    };
    const allOn = catalog.streams.every((s) => byKey.has(streamKey(s)));
    return h(
      Mui.TableContainer,
      { component: Mui.Paper, variant: 'outlined' },
      h(
        Mui.Table,
        { size: 'small', 'data-testid': 'inlet-streams-table' },
        h(
          Mui.TableHead,
          null,
          h(
            Mui.TableRow,
            null,
            h(Mui.TableCell, { padding: 'checkbox' }, h(Mui.Checkbox, { checked: allOn, onChange: (e) => onChange(e.target.checked ? { streams: catalog.streams.map((s) => byKey.get(streamKey(s)) || { stream: s, syncMode: 'full_refresh', destinationSyncMode: 'overwrite', cursorField: [], primaryKey: s.sourceDefinedPrimaryKey || [] }) } : { streams: [] }) })),
            h(Mui.TableCell, null, 'Stream'),
            h(Mui.TableCell, null, 'Columns'),
            h(Mui.TableCell, null, 'Sync mode'),
            h(Mui.TableCell, null, 'Cursor'),
            h(Mui.TableCell, null, 'Primary key'),
          ),
        ),
        h(
          Mui.TableBody,
          null,
          ...catalog.streams.map((stream) => {
            const key = streamKey(stream);
            const c = byKey.get(key);
            const columns = Object.keys((stream.jsonSchema && stream.jsonSchema.properties) || {});
            const mode = c ? `${c.syncMode}:${c.destinationSyncMode}` : '';
            const incremental = c && c.syncMode === 'incremental';
            const dedup = c && c.destinationSyncMode === 'append_dedup';
            return h(
              Mui.TableRow,
              { key, hover: true, 'data-testid': `inlet-stream-${key}` },
              h(Mui.TableCell, { padding: 'checkbox' }, h(Mui.Checkbox, { checked: !!c, onChange: (e) => toggle(stream, e.target.checked) })),
              h(Mui.TableCell, null, h(Mui.Typography, { variant: 'body2', fontWeight: 500 }, stream.name), stream.namespace ? h(Mui.Typography, { variant: 'caption', color: 'text.secondary' }, stream.namespace) : null),
              h(Mui.TableCell, null, columns.length),
              h(
                Mui.TableCell,
                { sx: { minWidth: 210 } },
                c
                  ? h(
                      Mui.Select,
                      {
                        size: 'small',
                        fullWidth: true,
                        value: mode,
                        onChange: (e) => {
                          const [syncMode, destinationSyncMode] = e.target.value.split(':');
                          update(stream, { syncMode, destinationSyncMode, cursorField: syncMode === 'incremental' ? (c.cursorField && c.cursorField.length ? c.cursorField : stream.defaultCursorField || []) : [] });
                        },
                      },
                      ...syncChoices(stream).map((o) => h(Mui.MenuItem, { key: o.value, value: o.value }, o.label)),
                    )
                  : null,
              ),
              h(
                Mui.TableCell,
                { sx: { minWidth: 120 } },
                incremental
                  ? stream.sourceDefinedCursor
                    ? (stream.defaultCursorField || []).join('.')
                    : h(
                        Mui.Select,
                        { size: 'small', fullWidth: true, displayEmpty: true, value: (c.cursorField || [])[0] || '', onChange: (e) => update(stream, { cursorField: e.target.value ? [e.target.value] : [] }) },
                        h(Mui.MenuItem, { value: '' }, h('em', null, 'Pick a column')),
                        ...columns.map((col) => h(Mui.MenuItem, { key: col, value: col }, col)),
                      )
                  : h(Mui.Typography, { variant: 'caption', color: 'text.secondary' }, '-'),
              ),
              h(
                Mui.TableCell,
                { sx: { minWidth: 120 } },
                dedup
                  ? h(
                      Mui.Select,
                      {
                        size: 'small',
                        fullWidth: true,
                        multiple: true,
                        displayEmpty: true,
                        value: (c.primaryKey || []).map((p) => p[0]),
                        renderValue: (v) => (v.length ? v.join(', ') : h('em', null, 'Pick columns')),
                        onChange: (e) => update(stream, { primaryKey: e.target.value.map((col) => [col]) }),
                      },
                      ...columns.map((col) => h(Mui.MenuItem, { key: col, value: col }, col)),
                    )
                  : h(Mui.Typography, { variant: 'caption', color: 'text.secondary' }, (stream.sourceDefinedPrimaryKey || []).map((p) => p.join('.')).join(', ') || '-'),
              ),
            );
          }),
        ),
      ),
    );
  };

  // ------------------------------------------------------------------- editor

  const ConnectorTile = ({ connector, selected, onClick }) =>
    h(
      Mui.Card,
      { variant: 'outlined', sx: { borderColor: selected ? 'primary.main' : 'divider', borderWidth: selected ? 2 : 1 }, 'data-testid': `inlet-connector-${connector.type}` },
      h(
        Mui.CardActionArea,
        { onClick, sx: { p: 1.5, display: 'flex', justifyContent: 'flex-start', gap: 1.5 } },
        connector.icon ? h('img', { src: connector.icon, alt: '', width: 32, height: 32 }) : h(InletIcon, { fontSize: 'large' }),
        h(
          Mui.Box,
          null,
          h(Mui.Typography, { variant: 'subtitle2' }, connector.displayName, h(Mui.Chip, { label: connector.releaseStage, size: 'small', sx: { ml: 1, height: 18, fontSize: 10 } })),
          h(Mui.Typography, { variant: 'caption', color: 'text.secondary' }, connector.description),
        ),
      ),
    );

  const CheckResult = ({ result }) =>
    result
      ? h(Mui.Alert, { severity: result.status === 'SUCCEEDED' ? 'success' : 'error', sx: { mt: 2 }, 'data-testid': 'inlet-check-result' }, result.status === 'SUCCEEDED' ? `Connection test passed${result.message ? `: ${result.message}` : ''}` : result.message || 'The connection test failed')
      : null;

  const ConnectionEditor = ({ connectors, studioConnections, initial, onSaved, onCancel }) => {
    const sources = connectors.filter((c) => c.kind === 'source');
    const destinations = connectors.filter((c) => c.kind === 'destination');
    const [step, setStep] = useState(0);
    const [name, setName] = useState(initial ? initial.name : '');
    const [sourceType, setSourceType] = useState(initial ? initial.source.type : (sources[0] && sources[0].type) || '');
    const [sourceConfig, setSourceConfig] = useState(initial ? initial.source.config : {});
    const [destType, setDestType] = useState(initial ? initial.destination.type : (destinations[0] && destinations[0].type) || '');
    const [destConfig, setDestConfig] = useState(initial ? initial.destination.config : {});
    const [catalog, setCatalog] = useState(null);
    const [configured, setConfigured] = useState(initial ? initial.catalog : { streams: [] });
    const [schedule, setSchedule] = useState(initial && initial.schedule ? initial.schedule : { type: 'manual' });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [sourceCheck, setSourceCheck] = useState(null);
    const [destCheck, setDestCheck] = useState(null);
    const source = sources.find((s) => s.type === sourceType);
    const destination = destinations.find((d) => d.type === destType);
    const savedId = initial ? initial.id : undefined;
    const sameSource = initial && initial.source.type === sourceType ? savedId : undefined;

    const run = async (fn) => {
      setBusy(true);
      setError(null);
      try {
        return await fn();
      } catch (e) {
        setError(messageOf(e));
        return undefined;
      } finally {
        setBusy(false);
      }
    };

    const testSource = () => run(async () => setSourceCheck(await call('inlet:check', 'source', sourceType, sourceConfig, sameSource)));
    const testDestination = () => run(async () => setDestCheck(await call('inlet:check', 'destination', destType, destConfig, initial && initial.destination.type === destType ? savedId : undefined)));

    const discover = () =>
      run(async () => {
        const found = await call('inlet:discover', sourceType, sourceConfig, sameSource);
        setCatalog(found);
        // Keep what was configured for streams that are still there, with their fresh schema.
        const fresh = new Map(found.streams.map((s) => [streamKey(s), s]));
        const kept = configured.streams.filter((c) => fresh.has(streamKey(c.stream))).map((c) => ({ ...c, stream: fresh.get(streamKey(c.stream)) }));
        setConfigured({ streams: kept.length || initial ? kept : found.streams.map((s) => defaultFor(s)) });
        setStep(1);
      });

    const defaultFor = (s) => {
      const cursor = s.defaultCursorField || [];
      const incremental = s.supportedSyncModes.includes('incremental') && cursor.length > 0;
      const pk = s.sourceDefinedPrimaryKey || [];
      return { stream: s, syncMode: incremental ? 'incremental' : 'full_refresh', destinationSyncMode: incremental ? (pk.length ? 'append_dedup' : 'append') : 'overwrite', cursorField: incremental ? cursor : [], primaryKey: pk };
    };

    const save = () =>
      run(async () => {
        const saved = await call('inlet:save', {
          id: savedId,
          name: name || `${source ? source.displayName : sourceType} to ${(studioConnections.find((c) => c.id === destConfig.connection_id) || {}).name || 'Studio'}`,
          source: { type: sourceType, config: sourceConfig },
          destination: { type: destType, config: destConfig },
          catalog: configured,
          schedule,
        });
        onSaved(saved);
      });

    const steps = ['Source', 'Streams', 'Destination'];
    const missingCursor = configured.streams.filter((c) => c.syncMode === 'incremental' && !c.stream.sourceDefinedCursor && !(c.cursorField || []).length);
    const missingKey = configured.streams.filter((c) => c.destinationSyncMode === 'append_dedup' && !(c.primaryKey || []).length);

    return h(
      Mui.Box,
      { sx: { p: 3, maxWidth: 1100 }, 'data-testid': 'inlet-editor' },
      h(Mui.Typography, { variant: 'h5', sx: { mb: 2 } }, initial ? `Edit ${initial.name}` : 'New Inlet connection'),
      h(Mui.Stepper, { activeStep: step, sx: { mb: 3 } }, ...steps.map((label) => h(Mui.Step, { key: label }, h(Mui.StepLabel, null, label)))),
      error ? h(Mui.Alert, { severity: 'error', sx: { mb: 2 }, onClose: () => setError(null), 'data-testid': 'inlet-error' }, error) : null,
      step === 0
        ? h(
            Mui.Box,
            null,
            sources.length === 0
              ? h(Mui.Alert, { severity: 'info' }, 'No source connector is installed yet. Install one from Settings → Extensions (for example "Inlet source: DuckDB") and switch it on.')
              : h(
                  Mui.Box,
                  null,
                  h(Mui.Typography, { variant: 'subtitle1', sx: { mb: 1 } }, 'Pick a source'),
                  h(Mui.Box, { sx: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 1.5, mb: 3 } }, ...sources.map((s) => h(ConnectorTile, { key: s.type, connector: s, selected: s.type === sourceType, onClick: () => { setSourceType(s.type); setSourceConfig({}); setSourceCheck(null); } }))),
                  source
                    ? h(
                        Mui.Paper,
                        { variant: 'outlined', sx: { p: 2 } },
                        h(Mui.Typography, { variant: 'subtitle1', sx: { mb: 2 } }, `${source.displayName} settings`),
                        h(SpecForm, { schema: source.spec.connectionSpecification, value: sourceConfig, onChange: setSourceConfig, studioConnections }),
                        h(CheckResult, { result: sourceCheck }),
                      )
                    : null,
                  h(
                    Mui.Stack,
                    { direction: 'row', spacing: 1, sx: { mt: 2 } },
                    h(Mui.Button, { onClick: onCancel }, 'Cancel'),
                    h(Mui.Box, { sx: { flex: 1 } }),
                    h(Mui.Button, { variant: 'outlined', disabled: busy || !source, onClick: testSource, 'data-testid': 'inlet-test-source' }, 'Test source'),
                    h(Mui.Button, { variant: 'contained', disabled: busy || !source, onClick: discover, 'data-testid': 'inlet-discover' }, busy ? 'Working...' : 'Next: find streams'),
                  ),
                ),
          )
        : null,
      step === 1 && catalog
        ? h(
            Mui.Box,
            null,
            h(Mui.Typography, { variant: 'body2', color: 'text.secondary', sx: { mb: 1.5 } }, `${catalog.streams.length} streams found. Pick the ones to sync and how each one syncs.`),
            h(StreamsTable, { catalog, configured, onChange: setConfigured }),
            missingCursor.length || missingKey.length
              ? h(Mui.Alert, { severity: 'warning', sx: { mt: 2 } }, [missingCursor.length ? `Pick a cursor for ${missingCursor.map((c) => c.stream.name).join(', ')}.` : '', missingKey.length ? ` Pick a primary key for ${missingKey.map((c) => c.stream.name).join(', ')}.` : ''].join(''))
              : null,
            h(
              Mui.Stack,
              { direction: 'row', spacing: 1, sx: { mt: 2 } },
              h(Mui.Button, { onClick: () => setStep(0) }, 'Back'),
              h(Mui.Box, { sx: { flex: 1 } }),
              h(Mui.Button, { variant: 'contained', disabled: !configured.streams.length || missingCursor.length > 0 || missingKey.length > 0, onClick: () => setStep(2), 'data-testid': 'inlet-next-destination' }, `Next: destination (${configured.streams.length} selected)`),
            ),
          )
        : null,
      step === 2
        ? h(
            Mui.Box,
            null,
            h(
              Mui.Paper,
              { variant: 'outlined', sx: { p: 2 } },
              h(Mui.Typography, { variant: 'subtitle1', sx: { mb: 2 } }, 'Write into'),
              destinations.length > 1
                ? h(Mui.TextField, { select: true, size: 'small', fullWidth: true, label: 'Destination', value: destType, onChange: (e) => { setDestType(e.target.value); setDestConfig({}); }, sx: { mb: 2 } }, ...destinations.map((d) => h(Mui.MenuItem, { key: d.type, value: d.type }, d.displayName)))
                : null,
              destination ? h(SpecForm, { schema: destination.spec.connectionSpecification, value: destConfig, onChange: setDestConfig, studioConnections }) : null,
              h(CheckResult, { result: destCheck }),
            ),
            h(
              Mui.Paper,
              { variant: 'outlined', sx: { p: 2, mt: 2 } },
              h(Mui.Typography, { variant: 'subtitle1', sx: { mb: 2 } }, 'Connection'),
              h(
                Mui.Stack,
                { spacing: 2 },
                h(Mui.TextField, { size: 'small', fullWidth: true, label: 'Name', value: name, placeholder: `${source ? source.displayName : ''} to ${(studioConnections.find((c) => c.id === destConfig.connection_id) || {}).name || '...'}`, onChange: (e) => setName(e.target.value), inputProps: { 'data-testid': 'inlet-name' } }),
                h(
                  Mui.Stack,
                  { direction: 'row', spacing: 2 },
                  h(
                    Mui.TextField,
                    { select: true, size: 'small', label: 'Sync', value: schedule.type, sx: { minWidth: 200 }, onChange: (e) => setSchedule(e.target.value === 'manual' ? { type: 'manual' } : { type: 'interval', minutes: schedule.minutes || 60 }) },
                    h(Mui.MenuItem, { value: 'manual' }, 'When I press Sync now'),
                    h(Mui.MenuItem, { value: 'interval' }, 'Every few minutes'),
                  ),
                  schedule.type === 'interval'
                    ? h(Mui.TextField, { size: 'small', type: 'number', label: 'Minutes between syncs', value: schedule.minutes, inputProps: { min: 5 }, helperText: 'At least 5. Runs while Studio is open.', onChange: (e) => setSchedule({ type: 'interval', minutes: Number(e.target.value) }) })
                    : null,
                ),
              ),
            ),
            h(
              Mui.Stack,
              { direction: 'row', spacing: 1, sx: { mt: 2 } },
              h(Mui.Button, { onClick: () => setStep(1) }, 'Back'),
              h(Mui.Box, { sx: { flex: 1 } }),
              h(Mui.Button, { variant: 'outlined', disabled: busy || !destination, onClick: testDestination, 'data-testid': 'inlet-test-destination' }, 'Test destination'),
              h(Mui.Button, { variant: 'contained', disabled: busy || !destination, onClick: save, 'data-testid': 'inlet-save' }, busy ? 'Saving...' : 'Save connection'),
            ),
          )
        : null,
    );
  };

  // ------------------------------------------------------------ detail page

  const JobLogs = ({ connectionId, job, live }) => {
    const [full, setFull] = useState(null);
    useEffect(() => {
      if (!live) call('inlet:job', connectionId, job.id).then(setFull).catch(() => {});
    }, [connectionId, job.id, live]);
    const lines = live ? live : (full && full.logs) || [];
    return h(
      Mui.Box,
      { component: 'pre', 'data-testid': 'inlet-job-logs', sx: { m: 0, p: 1.5, maxHeight: 260, overflow: 'auto', bgcolor: 'action.hover', borderRadius: 1, fontSize: 12, fontFamily: 'monospace', whiteSpace: 'pre-wrap' } },
      lines.length ? lines.map((l) => `${new Date(l.at).toLocaleTimeString()}  ${l.level.padEnd(5)}  ${l.message}`).join('\n') : 'No log lines.',
    );
  };

  const StreamProgress = ({ connection, job, state }) =>
    h(
      Mui.TableContainer,
      { component: Mui.Paper, variant: 'outlined' },
      h(
        Mui.Table,
        { size: 'small', 'data-testid': 'inlet-stream-status' },
        h(Mui.TableHead, null, h(Mui.TableRow, null, ...['Stream', 'Sync mode', 'Saved cursor', 'Read', 'Written', 'Status'].map((t) => h(Mui.TableCell, { key: t }, t)))),
        h(
          Mui.TableBody,
          null,
          ...connection.catalog.streams.map((c) => {
            const key = streamKey(c.stream);
            const s = (job && job.streams && job.streams[key]) || {};
            const saved = state && state.streams ? state.streams[key] : undefined;
            return h(
              Mui.TableRow,
              { key },
              h(Mui.TableCell, null, key),
              h(Mui.TableCell, null, SYNC_MODE_LABEL[`${c.syncMode}:${c.destinationSyncMode}`] + (c.syncMode === 'incremental' && c.cursorField && c.cursorField.length ? ` on ${c.cursorField.join('.')}` : '')),
              h(Mui.TableCell, { sx: { fontFamily: 'monospace', fontSize: 12 } }, saved ? Object.values(saved).map(String).join(', ') : '-'),
              h(Mui.TableCell, null, s.read !== undefined ? s.read.toLocaleString() : '-'),
              h(Mui.TableCell, null, s.committed !== undefined ? s.committed.toLocaleString() : '-'),
              h(Mui.TableCell, null, s.status ? h(Mui.Chip, { size: 'small', label: s.status, color: s.status === 'complete' ? 'success' : s.status === 'incomplete' ? 'error' : 'default' }) : '-'),
            );
          }),
        ),
      ),
    );

  const ConnectionDetail = ({ connection, studioConnections, onEdit, onDeleted, onChanged }) => {
    const [jobs, setJobs] = useState([]);
    const [live, setLive] = useState(null);
    const [liveLogs, setLiveLogs] = useState([]);
    const [state, setState] = useState(null);
    const [openJob, setOpenJob] = useState(null);
    const [error, setError] = useState(null);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const id = connection.id;

    const refresh = useCallback(() => {
      call('inlet:jobs', id).then(setJobs).catch((e) => setError(messageOf(e)));
      call('inlet:state', id).then(setState).catch(() => {});
    }, [id]);
    useEffect(() => {
      setLive(null);
      setLiveLogs([]);
      setOpenJob(null);
      refresh();
    }, [id, refresh]);

    useEvent('inlet:job', (job) => {
      if (job.connectionId !== id) return;
      if (job.status === 'running') setLive(job);
      else {
        setLive(null);
        refresh();
        onChanged();
        setOpenJob(job.id);
      }
    });
    useEvent('inlet:job-log', ({ connectionId, line }) => {
      if (connectionId === id) setLiveLogs((lines) => [...lines.slice(-499), line]);
    });

    const syncNow = async () => {
      setError(null);
      setLiveLogs([]);
      try {
        const job = await call('inlet:sync', id);
        setLive(job);
      } catch (e) {
        setError(messageOf(e));
      }
    };
    const stop = () => call('inlet:cancel', id);
    const reset = async () => {
      try {
        setState(await call('inlet:reset-state', id));
      } catch (e) {
        setError(messageOf(e));
      }
    };
    const remove = async () => {
      try {
        await call('inlet:delete', id);
        onDeleted();
      } catch (e) {
        setError(messageOf(e));
      }
    };

    const running = !!live || connection.running;
    const dest = studioConnections.find((c) => c.id === connection.destination.config.connection_id);
    const lastJob = live || jobs[0];

    return h(
      Mui.Box,
      { sx: { p: 3, maxWidth: 1200 }, 'data-testid': 'inlet-detail' },
      h(
        Mui.Stack,
        { direction: 'row', alignItems: 'center', spacing: 1, sx: { mb: 0.5 } },
        h(Mui.Typography, { variant: 'h5', sx: { flex: 1 } }, connection.name),
        running
          ? h(Mui.Button, { variant: 'outlined', color: 'warning', onClick: stop, 'data-testid': 'inlet-stop' }, 'Stop')
          : h(Mui.Button, { variant: 'contained', onClick: syncNow, disabled: !connection.source.available, 'data-testid': 'inlet-sync-now' }, 'Sync now'),
        h(Mui.Button, { onClick: onEdit, disabled: running || !connection.source.available }, 'Edit'),
        h(Mui.Button, { onClick: reset, disabled: running }, 'Reset cursors'),
        h(Mui.Button, { color: 'error', onClick: () => setConfirmDelete(true), disabled: running }, 'Delete'),
      ),
      h(
        Mui.Typography,
        { variant: 'body2', color: 'text.secondary', sx: { mb: 2 } },
        `${connection.source.type} → ${dest ? `${dest.name} (${dest.type})` : 'a Studio connection that is gone'}, schema ${connection.destination.config.schema || 'inlet'} · ${connection.schedule && connection.schedule.type === 'interval' ? `every ${connection.schedule.minutes} minutes` : 'manual'}`,
      ),
      !connection.source.available ? h(Mui.Alert, { severity: 'warning', sx: { mb: 2 } }, `The source connector ${connection.source.type} is not installed or is switched off.`) : null,
      error ? h(Mui.Alert, { severity: 'error', sx: { mb: 2 }, onClose: () => setError(null) }, error) : null,
      running ? h(Mui.LinearProgress, { sx: { mb: 2 } }) : null,
      lastJob
        ? h(
            Mui.Alert,
            { severity: lastJob.status === 'succeeded' ? 'success' : lastJob.status === 'running' ? 'info' : lastJob.status === 'cancelled' ? 'warning' : 'error', sx: { mb: 2 }, 'data-testid': 'inlet-last-job' },
            lastJob.status === 'running'
              ? `Syncing: ${Object.values(lastJob.streams || {}).reduce((n, s) => n + (s.read || 0), 0).toLocaleString()} records read so far`
              : `Last sync ${lastJob.status} ${fmtDate(lastJob.endedAt)}: ${lastJob.recordsRead.toLocaleString()} read, ${lastJob.recordsCommitted.toLocaleString()} written in ${fmtDuration(lastJob.durationMs)}${lastJob.error ? `. ${lastJob.error}` : ''}`,
          )
        : null,
      h(Mui.Typography, { variant: 'subtitle1', sx: { mb: 1 } }, 'Streams'),
      h(StreamProgress, { connection, job: lastJob, state }),
      running ? h(Mui.Box, { sx: { mt: 2 } }, h(Mui.Typography, { variant: 'subtitle1', sx: { mb: 1 } }, 'Live log'), h(JobLogs, { connectionId: id, job: live || {}, live: liveLogs })) : null,
      h(Mui.Typography, { variant: 'subtitle1', sx: { mt: 3, mb: 1 } }, 'Sync history'),
      jobs.length === 0
        ? h(Mui.Typography, { variant: 'body2', color: 'text.secondary' }, 'No syncs yet.')
        : h(
            Mui.TableContainer,
            { component: Mui.Paper, variant: 'outlined' },
            h(
              Mui.Table,
              { size: 'small', 'data-testid': 'inlet-jobs' },
              h(Mui.TableHead, null, h(Mui.TableRow, null, ...['Started', 'Trigger', 'Status', 'Read', 'Written', 'Took', ''].map((t) => h(Mui.TableCell, { key: t }, t)))),
              h(
                Mui.TableBody,
                null,
                ...jobs.flatMap((j) => [
                  h(
                    Mui.TableRow,
                    { key: j.id, hover: true },
                    h(Mui.TableCell, null, fmtDate(j.startedAt)),
                    h(Mui.TableCell, null, j.trigger),
                    h(Mui.TableCell, null, h(Mui.Chip, { size: 'small', label: j.status, color: STATUS_COLOR[j.status] || 'default' })),
                    h(Mui.TableCell, null, (j.recordsRead || 0).toLocaleString()),
                    h(Mui.TableCell, null, (j.recordsCommitted || 0).toLocaleString()),
                    h(Mui.TableCell, null, fmtDuration(j.durationMs)),
                    h(Mui.TableCell, { align: 'right' }, h(Mui.Button, { size: 'small', onClick: () => setOpenJob(openJob === j.id ? null : j.id) }, openJob === j.id ? 'Hide log' : 'Log')),
                  ),
                  openJob === j.id ? h(Mui.TableRow, { key: `${j.id}-log` }, h(Mui.TableCell, { colSpan: 7 }, h(JobLogs, { connectionId: id, job: j }))) : null,
                ]),
              ),
            ),
          ),
      h(
        Mui.Dialog,
        { open: confirmDelete, onClose: () => setConfirmDelete(false) },
        h(Mui.DialogTitle, null, `Delete ${connection.name}?`),
        h(Mui.DialogContent, null, h(Mui.Typography, { variant: 'body2' }, 'The connection, its saved cursors and its history are removed. Tables already written stay where they are.')),
        h(Mui.DialogActions, null, h(Mui.Button, { onClick: () => setConfirmDelete(false) }, 'Cancel'), h(Mui.Button, { color: 'error', onClick: remove }, 'Delete')),
      ),
    );
  };

  // ------------------------------------------------------------------ screen

  const InletScreen = () => {
    const [connections, setConnections] = useState([]);
    const [connectors, setConnectors] = useState([]);
    const [studioConnections, setStudioConnections] = useState([]);
    const [selected, setSelected] = useState(null);
    const [mode, setMode] = useState('view');
    const [error, setError] = useState(null);

    const load = useCallback(() => {
      Promise.all([call('inlet:connections'), call('inlet:connectors'), call('inlet:studio-connections')])
        .then(([list, kinds, studioList]) => {
          setConnections(list);
          setConnectors(kinds);
          setStudioConnections(studioList);
        })
        .catch((e) => setError(messageOf(e)));
    }, []);
    useEffect(load, [load]);
    useEvent('inlet:connectors-changed', load);
    useEvent('inlet:connections-changed', load);

    const current = connections.find((c) => c.id === selected);
    const sidebar = h(
      Mui.Box,
      { sx: { p: 1 } },
      h(Mui.Button, { fullWidth: true, variant: 'contained', size: 'small', onClick: () => { setSelected(null); setMode('new'); }, 'data-testid': 'inlet-new', sx: { mb: 1 } }, 'New connection'),
      connections.length === 0
        ? h(Mui.Typography, { variant: 'body2', color: 'text.secondary', sx: { p: 1 } }, 'No Inlet connections yet.')
        : h(
            Mui.List,
            { dense: true },
            ...connections.map((c) =>
              h(
                Mui.ListItemButton,
                { key: c.id, selected: c.id === selected, onClick: () => { setSelected(c.id); setMode('view'); }, 'data-testid': `inlet-connection-${c.id}` },
                h(Mui.ListItemText, {
                  primary: c.name,
                  secondary: c.running ? 'Syncing...' : c.lastSync ? `${c.lastSync.status} · ${fmtDate(c.lastSync.endedAt)}` : 'Never synced',
                  primaryTypographyProps: { noWrap: true },
                  secondaryTypographyProps: { noWrap: true, fontSize: 11 },
                }),
              ),
            ),
          ),
    );

    let main;
    if (mode === 'new' || (mode === 'edit' && current)) {
      main = h(ConnectionEditor, {
        key: mode === 'edit' ? current.id : 'new',
        connectors,
        studioConnections,
        initial: mode === 'edit' ? current : null,
        onCancel: () => setMode('view'),
        onSaved: (saved) => {
          load();
          setSelected(saved.id);
          setMode('view');
        },
      });
    } else if (current) {
      main = h(ConnectionDetail, { key: current.id, connection: current, studioConnections, onEdit: () => setMode('edit'), onDeleted: () => { setSelected(null); load(); }, onChanged: load });
    } else {
      const sourceCount = connectors.filter((c) => c.kind === 'source').length;
      main = h(
        Mui.Box,
        { sx: { p: 4, maxWidth: 720 } },
        h(Mui.Stack, { direction: 'row', spacing: 1.5, alignItems: 'center', sx: { mb: 1 } }, h(InletLogo, { sx: { fontSize: 48 } }), h(Mui.Typography, { variant: 'h4' }, 'Rosetta Inlet')),
        h(Mui.Typography, { variant: 'body1', color: 'text.secondary', sx: { mb: 2 } }, 'Move data from a source into one of your Studio connections, ready for dbt. Each Inlet connection reads the streams you pick, full refresh or incremental, and writes them as tables.'),
        h(Mui.Typography, { variant: 'body2', sx: { mb: 2 } }, `${sourceCount} source connector${sourceCount === 1 ? '' : 's'} installed: ${connectors.filter((c) => c.kind === 'source').map((c) => c.displayName).join(', ') || 'none yet'}.`),
        error ? h(Mui.Alert, { severity: 'error', sx: { mb: 2 } }, error) : null,
        h(Mui.Button, { variant: 'contained', onClick: () => setMode('new') }, 'New connection'),
      );
    }

    return h(studio.AppLayout, { panelTitle: 'Inlet', sidebarContent: sidebar }, h(Mui.Box, { sx: { height: '100%', overflow: 'auto' } }, main));
  };

  return {
    activate(extensionApi) {
      api = extensionApi;
      api.navigation.addItem({
        id: 'inlet',
        path: '/app/inlet',
        label: 'Inlet',
        description: 'Rosetta Inlet: move data from sources into your Studio connections',
        icon: InletIcon,
        testId: 'nav-item-inlet',
        order: 760,
      });
      api.screens.add({ id: 'inlet', paths: ['inlet'], Component: InletScreen });
      api.dashboard.addCard({
        id: 'inlet',
        title: 'Inlet',
        category: 'Data',
        description: 'Move data from sources into your Studio connections.',
        icon: InletLogo,
        path: '/app/inlet',
      });
    },
  };
});
