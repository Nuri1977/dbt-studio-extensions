// UI half of the Supabase extension: the tile, form and icon of a Supabase
// connection. A plain script in AMD shape, written without a build step so
// the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.supabase',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'supabase',
      displayName: 'Supabase',
      aliases: ['supabase-postgres', 'supavisor'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'postgres',
    };

    // A plain mark (not Supabase's logo): initials on a rounded square.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48cmVjdCB4PSI0IiB5PSI0IiB3aWR0aD0iMTIwIiBoZWlnaHQ9IjEyMCIgcng9IjI0IiBmaWxsPSIjMWY3YTUyIi8+PHJlY3QgeD0iMTgiIHk9Ijk2IiB3aWR0aD0iOTIiIGhlaWdodD0iOCIgcng9IjQiIGZpbGw9IiNmZmZmZmYiIGZpbGwtb3BhY2l0eT0iMC4zNSIvPjx0ZXh0IHg9IjY0IiB5PSI4MCIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iNTIiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNmZmZmZmYiIHRleHQtYW5jaG9yPSJtaWRkbGUiPlNiPC90ZXh0Pjwvc3ZnPgo=';

    const SSL_OPTIONS = [
      { value: 'disable', label: 'disable (no TLS: a local stack only)' },
      { value: 'require', label: 'require (encrypted, certificate not checked)' },
      { value: 'verify-ca', label: 'verify-ca (certificate checked)' },
      { value: 'verify-full', label: 'verify-full (certificate and host name checked)' },
    ];

    const MODE_OPTIONS = [
      { value: 'direct', label: 'Direct connection (db.<ref>.supabase.co:5432)', port: 5432 },
      { value: 'session', label: 'Session pooler (pooler host, port 5432)', port: 5432 },
      { value: 'transaction', label: 'Transaction pooler (pooler host, port 6543)', port: 6543 },
    ];

    const MODE_HELP = {
      direct:
        'One server connection for Studio. Hosted projects: IPv6 only unless the project has the IPv4 add-on; on an IPv4 network use the Session pooler.',
      session: 'Through Supavisor, one server connection per Studio connection; works on IPv4. The user is postgres.<project-ref>.',
      transaction:
        'Through Supavisor, a server connection is lent per transaction: no session state lasts. Studio sends no prepared statements and sets the search path with SET LOCAL inside each statement; dbt gets the session pooler (port 5432) of the same host.',
    };

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'db.<project-ref>.supabase.co (direct) or aws-0-<region>.pooler.supabase.com (pooler). A local stack: localhost' },
      { name: 'port', label: 'Port', helperText: '5432 (direct, session pooler) or 6543 (transaction pooler); 54322 for the Supabase CLI\'s local stack' },
      { name: 'database', label: 'Database', helperText: 'postgres' },
      { name: 'username', label: 'User', required: true, helperText: 'postgres (direct) or postgres.<project-ref> (pooler)' },
      { name: 'password', label: 'Password', type: 'password', helperText: 'The database password (Project Settings > Database), not an API key' },
    ];

    const isSupabaseHost = (host) => /(^|\.)supabase\.(co|com)$/i.test(String(host || '').trim());
    const isPoolerHost = (host) => /(^|\.)pooler\.supabase\.com$/i.test(String(host || '').trim());
    const portForMode = (mode) => (mode === 'transaction' ? 6543 : 5432);

    const emptyConnection = (name) => ({
      type: 'supabase',
      host: 'localhost',
      port: 5432,
      database: 'postgres',
      schema: 'public',
      username: 'postgres',
      password: '',
      sslmode: 'disable',
      mode: 'direct',
      showSystemSchemas: false,
      name: name || '',
    });

    // A field change and what follows from it: a Supabase host gets TLS
    // (require) and a pooler host a pooler mode; a new mode moves a port
    // that was a mode's default to the new mode's default.
    const adjust = (previous, field, value) => {
      const next = { ...previous, [field]: value };
      if (field === 'host') {
        if (isSupabaseHost(value) && (!next.sslmode || next.sslmode === 'disable')) next.sslmode = 'require';
        if (isPoolerHost(value) && next.mode === 'direct') {
          next.mode = Number(next.port) === 6543 ? 'transaction' : 'session';
        }
      }
      if (field === 'mode') {
        const port = Number(previous.port);
        if (!port || port === portForMode(previous.mode) || port === 5432 || port === 6543) next.port = portForMode(value);
      }
      return next;
    };

    // The fields the main half read from a pasted connection string.
    const applyParsed = (form, fields) => {
      const next = { ...form };
      ['host', 'port', 'username', 'database', 'sslmode', 'mode', 'schema'].forEach((key) => {
        if (fields[key] !== undefined && fields[key] !== '') next[key] = fields[key];
      });
      if (fields.password) next.password = fields.password;
      if (!next.name && fields.projectRef) next.name = `supabase-${fields.projectRef}`;
      return next;
    };

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed.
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
        const fields = { dbname: conn.database, schema: conn.schema };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    // The pasted connection string is not kept (it may hold the password).
    const normalize = (form) => {
      const host = String(form.host || '').trim();
      const mode = ['direct', 'session', 'transaction'].includes(form.mode)
        ? form.mode
        : isPoolerHost(host)
          ? Number(form.port) === 6543 ? 'transaction' : 'session'
          : 'direct';
      const saved = {
        ...form,
        type: 'supabase',
        host,
        port: Number(form.port) || portForMode(mode),
        database: String(form.database || '').trim() || 'postgres',
        schema: String(form.schema || '').trim() || 'public',
        username: String(form.username || '').trim(),
        sslmode: form.sslmode || (isSupabaseHost(host) ? 'require' : 'disable'),
        mode,
        showSystemSchemas: form.showSystemSchemas === true,
      };
      delete saved.connectionString;
      return saved;
    };

    // Set by activate: how the form asks the main half for schemas and
    // reads a connection string.
    let ipc = null;

    const SupabaseForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'supabase' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [choices, setChoices] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) => setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) =>
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'The Supabase database did not answer.' }),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => adjust(previous, field, value));
      };
      const toggle = (field) => (event) => {
        const { checked } = event.target;
        setStatus(null);
        setChoices([]);
        setForm((previous) => ({ ...previous, [field]: checked }));
      };

      const toSave = () => normalize(form);

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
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

      // Fills the form from a pasted connection string (the main half reads it).
      const fillFromString = async () => {
        if (!ipc) return;
        setStatus(null);
        try {
          const answer = await ipc.invoke('supabase:parse-connection-string', form.connectionString || '');
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: (answer && answer.error) || 'Could not read the connection string' });
            return;
          }
          setForm((previous) => ({ ...applyParsed(previous, answer.fields), connectionString: '' }));
          setStatus({
            severity: 'success',
            text: answer.fields.password ? 'Filled in from the connection string.' : 'Filled in from the connection string. Type the database password.',
          });
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not read the connection string: ${(error && error.message) || error}` });
        }
      };

      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('supabase:list-schemas', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list schemas: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list schemas: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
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

      const select = (name, label, options, value, helperText) =>
        h(
          Mui.TextField,
          { key: name, select: true, label, value, onChange: set(name), size: 'small', helperText },
          ...options.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
        );

      const required = SERVER_FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const mode = form.mode || 'direct';
      const current = form.schema;
      const pickerChoices = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerHelp = 'public if empty. Unqualified names look here first (then public, extensions), and dbt builds models here';

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Supabase Connection',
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
            sx: { maxWidth: 500, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 },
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
            Mui.Box,
            { key: 'string-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            h(Mui.TextField, {
              key: 'connectionString',
              label: 'Connection string (optional)',
              value: form.connectionString || '',
              onChange: set('connectionString'),
              size: 'small',
              sx: { flex: 1 },
              helperText: 'Paste the URI, psql line or keyword=value string from Connect in the Supabase dashboard',
            }),
            h(
              Mui.Button,
              {
                key: 'fill',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: fillFromString,
                disabled: !ipc || !String(form.connectionString || '').trim(),
                sx: { mt: 0.5 },
              },
              'Fill in',
            ),
          ),
          select('mode', 'Connection mode', MODE_OPTIONS, mode, MODE_HELP[mode]),
          ...SERVER_FIELDS.map(renderField),
          select(
            'sslmode',
            'SSL mode',
            SSL_OPTIONS,
            form.sslmode || 'disable',
            'Supabase hosts take TLS only: require, or verify-full with the project\'s CA certificate. A local stack: disable',
          ),
          h(
            Mui.Box,
            { key: 'schema-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            pickerChoices.length
              ? h(
                  Mui.TextField,
                  { key: 'schema', select: true, label: 'Schema', value: current || '', onChange: set('schema'), size: 'small', sx: { flex: 1 }, helperText: pickerHelp },
                  ...pickerChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
                )
              : h(Mui.TextField, { key: 'schema', label: 'Schema', value: current || '', onChange: set('schema'), size: 'small', sx: { flex: 1 }, helperText: pickerHelp }),
            h(
              Mui.Button,
              { key: 'list-schemas', type: 'button', size: 'small', variant: 'outlined', onClick: listChoices, disabled: !ipc || listing || !required, sx: { mt: 0.5 } },
              listing ? 'Listing...' : 'List schemas',
            ),
          ),
          h(Mui.FormControlLabel, {
            key: 'showSystemSchemas',
            label: 'Show Supabase system schemas',
            control: h(Mui.Checkbox, { checked: form.showSystemSchemas === true, onChange: toggle('showSystemSchemas') }),
          }),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects on its own (the driver is inside the extension). dbt uses the dbt-postgres adapter (Settings > dbt Core). The Data tree marks each table with its Row Level Security and policy count.',
          ),
          mode === 'transaction' &&
            h(
              Mui.Alert,
              { key: 'transaction-note', severity: 'warning' },
              'Transaction pooler: each statement may run on another server connection, so SET, PREPARE, temporary tables and LISTEN do not last between runs. dbt is pointed at the session pooler (port 5432) of the same host.',
            ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !required,
              sx: { alignSelf: 'flex-start' },
            },
            isTesting ? 'Testing...' : 'Test Connection',
          ),
        ),
      );
    };

    return {
      activate(api) {
        ipc = api.ipc || null;
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#1F7A52',
            Form: SupabaseForm,
            listDetails: (conn) => {
              const mode = conn.mode === 'session' ? ' (session pooler)' : conn.mode === 'transaction' ? ' (transaction pooler)' : '';
              return `${conn.host}:${conn.port || portForMode(conn.mode)}/${conn.database || 'postgres'}${mode}`;
            },
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) => {
              if (field === 'dbname') return conn.database || 'postgres';
              if (field === 'schema') return conn.schema || 'public';
              return '';
            },
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, adjust, applyParsed },
    };
  },
);
