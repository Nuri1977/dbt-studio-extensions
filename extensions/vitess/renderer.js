// UI half of the Vitess extension: the tile, form and icon of a Vitess or
// PlanetScale connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.vitess',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'vitess',
      displayName: 'Vitess / PlanetScale',
      aliases: ['planetscale', 'vtgate', 'psdb'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
      lineageDialect: 'mysql',
    };

    // A neutral mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPlZpdGVzcyAvIFBsYW5ldFNjYWxlPC90aXRsZT48cmVjdCB3aWR0aD0iMjQiIGhlaWdodD0iMjQiIHJ4PSI1IiBmaWxsPSIjM0QyQzhEIi8+PGcgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjRkZGRkZGIiBzdHJva2Utd2lkdGg9IjEuMyIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjYiPjxyZWN0IHg9IjQiIHk9IjMuNSIgd2lkdGg9IjQuNSIgaGVpZ2h0PSI1IiByeD0iMSIvPjxyZWN0IHg9IjkuNzUiIHk9IjMuNSIgd2lkdGg9IjQuNSIgaGVpZ2h0PSI1IiByeD0iMSIvPjxyZWN0IHg9IjE1LjUiIHk9IjMuNSIgd2lkdGg9IjQuNSIgaGVpZ2h0PSI1IiByeD0iMSIvPjwvZz48dGV4dCB4PSIxMiIgeT0iMTkuNSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iOCIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI0ZGRkZGRiI+VlQ8L3RleHQ+PC9zdmc+Cg==';

    const PLANETSCALE_HOST = 'aws.connect.psdb.cloud';
    const TABLET_TYPES = [
      { value: 'primary', label: 'primary (reads and writes)' },
      { value: 'replica', label: 'replica (reads, keyspace@replica)' },
      { value: 'rdonly', label: 'rdonly (reads for analytics, keyspace@rdonly)' },
    ];
    const WORKLOADS = [
      { value: 'oltp', label: 'OLTP (row limit per result, the default)' },
      { value: 'olap', label: 'OLAP (streamed, no row limit)' },
    ];

    // Help texts by flavor.
    const HELP = {
      vitess: {
        host: 'The vtgate host. Docker (vttestserver): localhost',
        port: "vtgate's MySQL port (vttestserver: PORT + 3)",
        username: "A user of vtgate's MySQL auth (any name when vtgate has none)",
        password: 'The user’s password, if vtgate checks one',
      },
      planetscale: {
        host: `PlanetScale: ${PLANETSCALE_HOST} (or the host the console shows)`,
        port: '3306',
        username: 'The user name of a password made in the PlanetScale console (Connect)',
        password: 'The password shown once when it was made (pscale_pw_...)',
      },
    };

    const flavorOf = (form) => (form.flavor === 'planetscale' ? 'planetscale' : 'vitess');

    const serverFields = (flavor) => [
      { name: 'host', label: 'Host', required: true, helperText: HELP[flavor].host },
      { name: 'port', label: 'Port', helperText: HELP[flavor].port },
      { name: 'username', label: 'User', required: true, helperText: HELP[flavor].username },
      { name: 'password', label: 'Password', type: 'password', helperText: HELP[flavor].password },
    ];

    const emptyConnection = (name) => ({
      type: 'vitess',
      flavor: 'vitess',
      host: 'localhost',
      port: 3306,
      username: 'root',
      password: '',
      keyspace: '',
      tabletType: 'primary',
      workload: 'oltp',
      queryTimeoutMs: 0,
      ssl: false,
      trustServerCertificate: false,
      name: name || '',
    });

    // Switching the flavor fills in PlanetScale's host, port and TLS, or
    // goes back to a local vtgate; values the user typed are kept.
    const withFlavor = (form, flavor) => {
      const next = { ...form, flavor };
      if (flavor === 'planetscale') {
        if (!form.host || form.host === 'localhost' || form.host === '127.0.0.1') next.host = PLANETSCALE_HOST;
        next.port = 3306;
        if (form.username === 'root') next.username = '';
        next.ssl = true;
        next.trustServerCertificate = false;
      } else if (form.host === PLANETSCALE_HOST) {
        next.host = 'localhost';
        next.ssl = false;
      }
      return next;
    };

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed. A keyspace is both the dbname and
    // the schema.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text) await set(text, name);
        else if (remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
      if (secure.setConnectionField) {
        const fields = { dbname: conn.keyspace, schema: conn.keyspace };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    // PlanetScale always uses TLS with a checked certificate.
    const normalize = (form) => {
      const flavor = flavorOf(form);
      const timeout = Number(form.queryTimeoutMs);
      return {
        ...form,
        type: 'vitess',
        flavor,
        host: String(form.host || '').trim(),
        port: Number(form.port) || 3306,
        username: String(form.username || '').trim(),
        keyspace: String(form.keyspace || '').trim(),
        tabletType: TABLET_TYPES.some((t) => t.value === form.tabletType) ? form.tabletType : 'primary',
        workload: form.workload === 'olap' ? 'olap' : 'oltp',
        queryTimeoutMs: Number.isFinite(timeout) && timeout > 0 ? Math.floor(timeout) : 0,
        ssl: flavor === 'planetscale' ? true : Boolean(form.ssl),
        trustServerCertificate: flavor === 'planetscale' ? false : Boolean(form.ssl && form.trustServerCertificate),
      };
    };

    // The line under the name in the connection list.
    const listDetails = (conn) => {
      const target = conn.tabletType && conn.tabletType !== 'primary' ? `${conn.keyspace || ''}@${conn.tabletType}` : conn.keyspace || '';
      const where = `${conn.host}:${conn.port || 3306}/${target}`;
      const extra = conn.workload === 'olap' ? ' (OLAP)' : '';
      return conn.flavor === 'planetscale' ? `PlanetScale ${where}${extra}` : `${where}${extra}`;
    };

    // A keyspace in the picker: "demo (sharded: -80, 80-)".
    const keyspaceLabel = (item) => {
      if (!item || typeof item !== 'object') return String(item);
      if (!item.sharded) return `${item.name} (unsharded)`;
      const shards = item.shards || [];
      return shards.length ? `${item.name} (sharded: ${shards.join(', ')})` : `${item.name} (sharded)`;
    };

    // The Topology panel's rows: one per shard, with its tablets by type.
    const topologyRows = (topology) => {
      const rows = [];
      ((topology && topology.keyspaces) || []).forEach((keyspace) => {
        const shards = keyspace.shards && keyspace.shards.length ? keyspace.shards : ['?'];
        shards.forEach((shard) => {
          let tablets = 'not listed';
          if (keyspace.tablets) {
            const mine = keyspace.tablets.filter((t) => t.shard === shard);
            const count = (type) => mine.filter((t) => t.type === type).length;
            tablets = ['primary', 'replica', 'rdonly']
              .map((type) => `${count(type)} ${type}`)
              .join(', ');
            const notServing = mine.filter((t) => t.state && t.state !== 'SERVING').length;
            if (notServing) tablets += `, ${notServing} not serving`;
          }
          rows.push({ keyspace: keyspace.name, sharded: keyspace.sharded ? 'yes' : 'no', shard, tablets });
        });
      });
      return rows;
    };

    // Set by activate: how the form asks the main half for keyspaces.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const VitessForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'vitess' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [choices, setChoices] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [topology, setTopology] = React.useState(null);
      const [reading, setReading] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore, where dbt reads the login. Missing on Studio
      // builds without it.
      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);
      const flavor = flavorOf(form);

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) => setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) =>
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'vtgate did not answer.' }),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const toggle = (field) => (event) => {
        const { checked } = event.target;
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: checked };
          if (field === 'ssl' && !checked) next.trustServerCertificate = false;
          return next;
        });
      };
      const setFlavor = (event) => {
        const { value } = event.target;
        setStatus(null);
        setChoices([]);
        setTopology(null);
        setForm((previous) => withFlavor(previous, value === 'planetscale' ? 'planetscale' : 'vitess'));
      };

      const toSave = () => normalize(form);

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        // Put the login where Studio reads it before a dbt or Rosetta
        // command, as Studio's own forms do on save.
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login for dbt: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the keyspaces.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('vitess:list-keyspaces', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list keyspaces: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list keyspaces: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      // Asks the main half for the keyspaces, shards and tablets.
      const readTopology = async () => {
        if (!ipc) return;
        setReading(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('vitess:topology', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not read the topology: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setTopology(answer.topology);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not read the topology: ${(error && error.message) || error}` });
        } finally {
          setReading(false);
        }
      };

      const renderField = (spec) =>
        h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: set(spec.name),
          size: 'small',
          type: spec.type,
          required: spec.required,
          helperText: spec.helperText,
        });

      const renderSelect = (field, label, options, helperText) =>
        h(
          Mui.TextField,
          { key: field, select: true, label, value: form[field], onChange: set(field), size: 'small', helperText },
          ...options.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
        );

      const fields = serverFields(flavor);
      const required = fields.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const current = form.keyspace;
      const names = choices.map((item) => (item && typeof item === 'object' ? item.name : String(item)));
      const pickerChoices = names.includes(current) || !current ? choices : [{ name: current }, ...choices];
      const pickerHelp =
        flavor === 'planetscale'
          ? 'The PlanetScale database name (one keyspace); dbt builds models here'
          : 'A keyspace is a database; dbt builds models here (always on the primary tablets)';
      const rows = topologyRows(topology);

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Vitess / PlanetScale Connection',
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isStoring || isCreating || isUpdating,
        }),
        h(
          Mui.Box,
          {
            component: 'form',
            onSubmit: save,
            sx: { maxWidth: 520, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 },
          },
          h(Mui.TextField, {
            key: 'name',
            label: 'Connection Name',
            value: form.name,
            onChange: set('name'),
            size: 'small',
            required: true,
            error: Boolean(form.name) && !nameCheck.isValid,
            helperText: form.name && !nameCheck.isValid ? nameCheck.message : '',
          }),
          h(
            Mui.TextField,
            {
              key: 'flavor',
              select: true,
              label: 'Server',
              value: flavor,
              onChange: setFlavor,
              size: 'small',
              helperText:
                flavor === 'planetscale'
                  ? 'PlanetScale (MySQL): host, user and password from the console’s Connect page'
                  : 'A vtgate you run: the Vitess operator, a cluster or vttestserver in Docker',
            },
            h(Mui.MenuItem, { key: 'vitess', value: 'vitess' }, 'Vitess (self-managed vtgate)'),
            h(Mui.MenuItem, { key: 'planetscale', value: 'planetscale' }, 'PlanetScale'),
          ),
          ...fields.map(renderField),
          h(
            Mui.Box,
            { key: 'keyspace-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            pickerChoices.length
              ? h(
                  Mui.TextField,
                  {
                    key: 'keyspace',
                    select: true,
                    label: 'Keyspace',
                    value: current || '',
                    onChange: set('keyspace'),
                    size: 'small',
                    required: true,
                    sx: { flex: 1 },
                    helperText: pickerHelp,
                  },
                  ...pickerChoices.map((item) => {
                    const value = item && typeof item === 'object' ? item.name : String(item);
                    return h(Mui.MenuItem, { key: value, value }, keyspaceLabel(item));
                  }),
                )
              : h(Mui.TextField, {
                  key: 'keyspace',
                  label: 'Keyspace',
                  value: current || '',
                  onChange: set('keyspace'),
                  size: 'small',
                  required: true,
                  sx: { flex: 1 },
                  helperText: pickerHelp,
                }),
            h(
              Mui.Button,
              {
                key: 'list-keyspaces',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !required,
                sx: { mt: 0.5 },
              },
              listing ? 'Listing...' : 'List keyspaces',
            ),
          ),
          renderSelect('tabletType', 'Tablet type', TABLET_TYPES, 'Where the SQL Editor and Notebooks read; writes need primary'),
          renderSelect('workload', 'Workload', WORKLOADS, 'OLAP streams big results; OLTP stops at the tablet’s row limit (10,000 by default)'),
          h(Mui.TextField, {
            key: 'queryTimeoutMs',
            label: 'Query timeout (ms)',
            value: form.queryTimeoutMs == null ? '' : form.queryTimeoutMs,
            onChange: set('queryTimeoutMs'),
            size: 'small',
            type: 'number',
            helperText: "vtgate's query_timeout for each statement; 0 keeps the server's own limit",
          }),
          flavor === 'planetscale'
            ? h(
                Mui.Alert,
                { key: 'tls-note', severity: 'info' },
                'PlanetScale accepts TLS only: the connection always uses TLS and checks the certificate.',
              )
            : h(Mui.FormControlLabel, {
                key: 'ssl',
                label: 'Use TLS',
                control: h(Mui.Checkbox, { checked: Boolean(form.ssl), onChange: toggle('ssl'), size: 'small' }),
              }),
          flavor !== 'planetscale' &&
            form.ssl &&
            h(Mui.FormControlLabel, {
              key: 'trustServerCertificate',
              label: 'Trust the server certificate (self-signed, not checked)',
              control: h(Mui.Checkbox, {
                checked: Boolean(form.trustServerCertificate),
                onChange: toggle('trustServerCertificate'),
                size: 'small',
              }),
            }),
          flavor === 'planetscale' &&
            h(
              Mui.Alert,
              { key: 'planetscale-note', severity: 'warning' },
              'The PlanetScale settings follow PlanetScale’s documentation and have not been tested against a real PlanetScale database.',
            ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects on its own (the driver is inside the extension). dbt also needs the dbt-mysql adapter (Settings > dbt Core) and, for sharded keyspaces, the macros in the extension’s dbt-macros folder.',
          ),
          topology &&
            h(
              Mui.Box,
              { key: 'topology', sx: { display: 'flex', flexDirection: 'column', gap: 1 } },
              h(
                Mui.Typography,
                { key: 'topology-title', variant: 'subtitle2' },
                topology.version ? `Keyspaces and shards (${topology.version})` : 'Keyspaces and shards',
              ),
              h(
                Mui.Table,
                { key: 'topology-table', size: 'small' },
                h(
                  Mui.TableHead,
                  { key: 'head' },
                  h(
                    Mui.TableRow,
                    { key: 'head-row' },
                    ...['Keyspace', 'Sharded', 'Shard', 'Tablets'].map((title) => h(Mui.TableCell, { key: title }, title)),
                  ),
                ),
                h(
                  Mui.TableBody,
                  { key: 'body' },
                  ...rows.map((row) =>
                    h(
                      Mui.TableRow,
                      { key: `${row.keyspace}/${row.shard}` },
                      h(Mui.TableCell, { key: 'k' }, row.keyspace),
                      h(Mui.TableCell, { key: 's' }, row.sharded),
                      h(Mui.TableCell, { key: 'sh' }, row.shard),
                      h(Mui.TableCell, { key: 't' }, row.tablets),
                    ),
                  ),
                ),
              ),
              !topology.tabletsListed &&
                h(
                  Mui.Typography,
                  { key: 'topology-note', variant: 'caption', color: 'text.secondary' },
                  'This server does not list its tablets (SHOW VITESS_TABLETS was refused).',
                ),
            ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Box,
            { key: 'buttons', sx: { display: 'flex', gap: 1 } },
            h(
              Mui.Button,
              {
                key: 'test',
                type: 'button',
                variant: 'contained',
                onClick: () => test(toSave()),
                disabled: isTesting || !required,
              },
              isTesting ? 'Testing...' : 'Test Connection',
            ),
            h(
              Mui.Button,
              {
                key: 'topology-button',
                type: 'button',
                variant: 'outlined',
                onClick: readTopology,
                disabled: !ipc || reading || !required,
              },
              reading ? 'Reading...' : 'Show keyspaces and shards',
            ),
          ),
        ),
      );
    };

    return {
      activate(api) {
        ipc = api.ipc || null;
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#3D2C8D',
            Form: VitessForm,
            listDetails,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) => (field === 'dbname' || field === 'schema' ? conn.keyspace || '' : ''),
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, withFlavor, listDetails, keyspaceLabel, topologyRows, VitessForm },
    };
  },
);
