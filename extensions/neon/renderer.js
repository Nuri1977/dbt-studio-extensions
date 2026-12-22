// UI half of the Neon extension: the tile, form and icon of a Neon
// connection. A plain script in AMD shape, written without a build step so
// the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.neon',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'neon',
      displayName: 'Neon',
      aliases: ['neon-postgres', 'neondb'],
      capabilities: { dbt: true },
      secrets: [
        { field: 'username', key: 'user' },
        { field: 'password', key: 'password' },
        { field: 'neonApiKey', key: 'neon-api-key', exportable: false },
      ],
      storedKeys: ['neon-api-key'],
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'postgres',
    };

    // A plain mark (not Neon's logo): initials on a rounded square.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48cmVjdCB4PSI0IiB5PSI0IiB3aWR0aD0iMTIwIiBoZWlnaHQ9IjEyMCIgcng9IjI0IiBmaWxsPSIjMGY3NjZlIi8+PHJlY3QgeD0iMTgiIHk9IjE4IiB3aWR0aD0iOTIiIGhlaWdodD0iOTIiIHJ4PSIxNiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utb3BhY2l0eT0iMC4zNSIgc3Ryb2tlLXdpZHRoPSI2Ii8+PHRleHQgeD0iNjQiIHk9IjgyIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI1MiIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI2ZmZmZmZiIgdGV4dC1hbmNob3I9Im1pZGRsZSI+TmU8L3RleHQ+PC9zdmc+Cg==';

    // ------------------------------------------------- Neon hosts
    // (the same rules as in main.js)
    const NEON_HOST = /^(ep-[a-z0-9]+(?:-[a-z0-9]+)*?)(-pooler)?(\..+\.neon\.tech)$/i;
    const trimmed = (value) => String(value == null ? '' : value).trim();
    const isNeonHost = (host) => /\.neon\.tech$/i.test(trimmed(host));
    const isPooledHost = (host) => Boolean((NEON_HOST.exec(trimmed(host)) || [])[2]);
    const pooledHostOf = (host) => {
      const match = NEON_HOST.exec(trimmed(host));
      return match ? `${match[1]}-pooler${match[3]}` : trimmed(host);
    };
    const directHostOf = (host) => {
      const match = NEON_HOST.exec(trimmed(host));
      return match ? `${match[1]}${match[3]}` : trimmed(host);
    };

    // A connection string as the Neon console's Connect dialog shows it:
    //   postgresql://neondb_owner:npg_xxx@ep-cool-darkness-123456-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require
    // also with `psql '...'` around it. Gives the form's fields.
    const parseConnectionString = (text) => {
      let value = trimmed(text);
      const quoted = /^(?:psql\s+)?(['"])(.*)\1$/s.exec(value);
      if (quoted) value = quoted[2].trim();
      else value = value.replace(/^psql\s+/, '');
      if (!/^postgres(ql)?:\/\//i.test(value)) {
        throw new Error('Paste a connection string that starts with postgresql://');
      }
      let url;
      try {
        url = new URL(value.replace(/^postgres(ql)?:/i, 'http:'));
      } catch {
        throw new Error('This connection string could not be read');
      }
      const params = url.searchParams;
      const host = decodeURIComponent(url.hostname);
      if (!host) throw new Error('The connection string has no host');
      const result = {
        host,
        port: Number(url.port) || 5432,
        database: decodeURIComponent(url.pathname.replace(/^\//, '')) || 'neondb',
        pooled: isPooledHost(host),
        sslmode: params.get('sslmode') || (isNeonHost(host) ? 'require' : 'disable'),
        channelBinding: params.get('channel_binding') !== 'disable',
        endpointOption: /(^|\s)endpoint=/.test(params.get('options') || ''),
      };
      if (!['disable', 'require', 'verify-ca', 'verify-full'].includes(result.sslmode)) result.sslmode = 'require';
      if (result.sslmode === 'disable' && isNeonHost(host)) result.sslmode = 'require';
      if (url.username) result.username = decodeURIComponent(url.username);
      if (url.password) result.password = decodeURIComponent(url.password);
      return result;
    };

    const SSL_OPTIONS = [
      { value: 'require', label: 'require (encrypted; what Neon shows)' },
      { value: 'verify-full', label: 'verify-full (certificate and host name checked)' },
      { value: 'verify-ca', label: 'verify-ca (certificate checked)' },
      { value: 'disable', label: 'disable (no TLS; never for Neon)' },
    ];

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The compute endpoint, e.g. ep-cool-darkness-123456.us-east-2.aws.neon.tech' },
      { name: 'port', label: 'Port', helperText: '5432' },
      { name: 'database', label: 'Database', helperText: 'neondb by default' },
      { name: 'username', label: 'User', required: true, helperText: 'The role, e.g. neondb_owner' },
      { name: 'password', label: 'Password', type: 'password', helperText: 'The role password (npg_...)' },
    ];

    const POOLED_HELP =
      'Pooled: the -pooler host, PgBouncer in transaction mode, for many short connections. No session state carries over between ' +
      'statements (SET, temporary tables, named prepared statements, LISTEN, session advisory locks), so the schema is not the search ' +
      'path: qualify names (demo.flights). dbt always uses the direct host.';

    const emptyConnection = (name) => ({
      type: 'neon',
      host: '',
      port: 5432,
      database: 'neondb',
      schema: 'public',
      username: '',
      password: '',
      sslmode: 'require',
      channelBinding: true,
      pooled: false,
      endpointOption: false,
      connectTimeout: 30,
      neonProjectId: '',
      neonBranchId: '',
      neonApiKey: '',
      name: name || '',
    });

    const API_KEY_FIELD = 'neon-api-key';

    // Puts the login, the env fields and the Neon API key where Studio
    // keeps secrets (its keystore: db-user-<name>, db-password-<name>,
    // db-<field>-<name>, db-neon-api-key-<name>). An empty value is removed.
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
        const fields = { dbname: conn.database, schema: conn.schema, [API_KEY_FIELD]: conn.neonApiKey };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]).trim();
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // What is saved: trimmed text, numbers as numbers, defaults filled in;
    // the API key stays in the keystore only.
    const normalize = (form) => {
      const host = trimmed(form.host);
      const saved = {
        ...form,
        type: 'neon',
        host: form.pooled ? pooledHostOf(host) : directHostOf(host),
        port: Number(form.port) || 5432,
        database: trimmed(form.database) || 'neondb',
        schema: trimmed(form.schema) || 'public',
        username: trimmed(form.username),
        sslmode: form.sslmode || 'require',
        channelBinding: form.channelBinding !== false,
        pooled: Boolean(form.pooled),
        endpointOption: Boolean(form.endpointOption),
        connectTimeout: Number(form.connectTimeout) || 30,
        neonProjectId: trimmed(form.neonProjectId),
        neonBranchId: trimmed(form.neonBranchId),
      };
      if (saved.sslmode === 'disable' && isNeonHost(host)) saved.sslmode = 'require';
      delete saved.neonApiKey;
      return saved;
    };

    let ipc = null;

    const NeonForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'neon' ? saved : {}),
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [pasted, setPasted] = React.useState('');
      const [schemas, setSchemas] = React.useState([]);
      const [projects, setProjects] = React.useState([]);
      const [branches, setBranches] = React.useState([]);
      const [databases, setDatabases] = React.useState([]);
      const [busy, setBusy] = React.useState('');
      const [isStoring, setIsStoring] = React.useState(false);

      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);

      // An edited connection reads its API key back from the keystore.
      React.useEffect(() => {
        const savedName = connection && connection.connection && connection.connection.name;
        if (!savedName || !secure || typeof secure.getConnectionField !== 'function') return;
        Promise.resolve(secure.getConnectionField(API_KEY_FIELD, savedName))
          .then((key) => {
            if (key) setForm((previous) => ({ ...previous, neonApiKey: previous.neonApiKey || key }));
          })
          .catch(() => {});
      }, []);

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) => setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) =>
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'Neon did not answer.' }),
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
          // The pooled switch moves the host to the -pooler endpoint and back.
          if (field === 'pooled') next.host = checked ? pooledHostOf(previous.host) : directHostOf(previous.host);
          return next;
        });
      };

      const applyPasted = () => {
        try {
          const fields = parseConnectionString(pasted);
          setForm((previous) => ({ ...previous, ...fields }));
          setPasted('');
          setStatus({ severity: 'info', text: `Filled in from the connection string${fields.pooled ? ' (pooled endpoint)' : ''}.` });
        } catch (error) {
          setStatus({ severity: 'error', text: (error && error.message) || String(error) });
        }
      };

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = normalize(form);
        setIsStoring(true);
        try {
          await storeLogin(secure, { ...toStore, neonApiKey: form.neonApiKey });
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login for dbt: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half; `apply` gets the items.
      const ask = async (channel, label, payload, apply) => {
        if (!ipc) return;
        setBusy(channel);
        setStatus(null);
        try {
          const answer = await ipc.invoke(channel, payload);
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list ${label}: ${(answer && answer.error) || 'no answer'}` });
          } else {
            apply(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list ${label}: ${(error && error.message) || error}` });
        } finally {
          setBusy('');
        }
      };
      const api = () => ({ apiKey: trimmed(form.neonApiKey), projectId: trimmed(form.neonProjectId), branchId: trimmed(form.neonBranchId) });
      const listSchemas = () => ask('neon:list-schemas', 'schemas', normalize(form), setSchemas);
      const listProjects = () => ask('neon:list-projects', 'projects', api(), setProjects);
      const listBranches = () => ask('neon:list-branches', 'branches', api(), setBranches);
      const listDatabases = () => ask('neon:list-databases', 'databases', api(), setDatabases);

      // Picking a branch puts its compute endpoint's host in the form.
      const pickBranch = (event) => {
        const id = event.target.value;
        const branch = branches.find((b) => b.id === id);
        setForm((previous) => {
          const next = { ...previous, neonBranchId: id };
          if (branch && branch.host) next.host = previous.pooled ? pooledHostOf(branch.host) : directHostOf(branch.host);
          return next;
        });
      };

      const field = (spec) =>
        h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: set(spec.name),
          size: 'small',
          type: spec.type,
          required: spec.required,
          helperText: spec.helperText,
          sx: spec.sx,
        });
      const picker = (name, label, value, items, onChange, helperText) =>
        h(
          Mui.TextField,
          { key: name, select: true, label, value: value || '', onChange, size: 'small', sx: { flex: 1 }, helperText },
          ...items.map((item) => h(Mui.MenuItem, { key: item.value, value: item.value }, item.label)),
        );
      const button = (key, label, onClick, disabled) =>
        h(
          Mui.Button,
          { key, type: 'button', size: 'small', variant: 'outlined', onClick, disabled: !ipc || Boolean(busy) || disabled, sx: { mt: 0.5 } },
          busy && busy.endsWith(key) ? 'Listing...' : label,
        );
      const row = (key, ...children) => h(Mui.Box, { key, sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } }, ...children);
      const check = (name, label) =>
        h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Switch, { checked: Boolean(form[name]), onChange: toggle(name), size: 'small' }),
        });

      const required = SERVER_FIELDS.every((spec) => !spec.required || trimmed(form[spec.name]));
      const schemaChoices = schemas.includes(form.schema) || !form.schema ? schemas : [form.schema, ...schemas];
      const hasKey = Boolean(trimmed(form.neonApiKey));
      const branchChoices = branches.map((b) => ({
        value: b.id,
        label: `${b.name}${b.default ? ' (default)' : ''}${b.host ? '' : ' (no compute)'}`,
      }));
      const neonHost = isNeonHost(form.host);

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Neon Connection',
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isStoring || isCreating || isUpdating,
        }),
        h(
          Mui.Box,
          { component: 'form', onSubmit: save, sx: { maxWidth: 520, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 } },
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
          row(
            'paste-row',
            h(Mui.TextField, {
              key: 'paste',
              label: 'Connection string',
              value: pasted,
              onChange: (event) => setPasted(event.target.value),
              size: 'small',
              type: 'password',
              sx: { flex: 1 },
              helperText: 'Paste it from the Neon console (Connect): the fields below are filled in',
            }),
            h(
              Mui.Button,
              { key: 'apply', type: 'button', size: 'small', variant: 'outlined', onClick: applyPasted, disabled: !trimmed(pasted), sx: { mt: 0.5 } },
              'Fill in',
            ),
          ),
          ...SERVER_FIELDS.map(field),
          check('pooled', 'Pooled connection (-pooler endpoint)'),
          form.pooled && h(Mui.Alert, { key: 'pooled-note', severity: 'warning' }, POOLED_HELP),
          h(
            Mui.TextField,
            {
              key: 'sslmode',
              select: true,
              label: 'SSL mode',
              value: form.sslmode || 'require',
              onChange: set('sslmode'),
              size: 'small',
              helperText: neonHost ? 'Neon takes TLS only: require or verify-full' : 'A local stand-in server: what it accepts',
            },
            ...SSL_OPTIONS.filter((o) => !(neonHost && o.value === 'disable')).map((o) => h(Mui.MenuItem, { key: o.value, value: o.value }, o.label)),
          ),
          check('channelBinding', 'Channel binding (SCRAM-SHA-256-PLUS, as channel_binding=require)'),
          check('endpointOption', 'Send the endpoint id in options (only for networks that strip SNI)'),
          field({ name: 'connectTimeout', label: 'Connect timeout (seconds)', helperText: 'A suspended compute wakes on the first connection; Studio tries once more if it times out' }),
          row(
            'schema-row',
            schemaChoices.length
              ? picker('schema', 'Schema', form.schema, schemaChoices.map((s) => ({ value: s, label: s })), set('schema'), 'public if empty')
              : field({ name: 'schema', label: 'Schema', helperText: 'public if empty. dbt builds models here', sx: { flex: 1 } }),
            button('list-schemas', 'List schemas', listSchemas, !required),
          ),
          h(Mui.Divider, { key: 'api-divider' }),
          h(Mui.Typography, { key: 'api-title', variant: 'subtitle2' }, 'Neon API (optional): pick a branch'),
          field({ name: 'neonApiKey', label: 'Neon API key', type: 'password', helperText: 'Account settings > API keys. Kept in the keystore; used only for these pickers' }),
          row(
            'project-row',
            projects.length
              ? picker('neonProjectId', 'Project', form.neonProjectId, projects.map((p) => ({ value: p.id, label: `${p.name} (${p.id})` })), set('neonProjectId'))
              : field({ name: 'neonProjectId', label: 'Project id', helperText: 'Project settings > General', sx: { flex: 1 } }),
            button('list-projects', 'List projects', listProjects, !hasKey),
          ),
          row(
            'branch-row',
            branchChoices.length
              ? picker('neonBranchId', 'Branch', form.neonBranchId, branchChoices, pickBranch, "Picking a branch puts its compute's host above")
              : field({ name: 'neonBranchId', label: 'Branch id', helperText: 'br-...', sx: { flex: 1 } }),
            button('list-branches', 'List branches', listBranches, !hasKey || !trimmed(form.neonProjectId)),
          ),
          row(
            'database-row',
            databases.length
              ? picker('database', 'Database of the branch', form.database, databases.map((d) => ({ value: d.name, label: `${d.name}${d.owner ? ` (${d.owner})` : ''}` })), set('database'))
              : h(Mui.Box, { key: 'database-spacer', sx: { flex: 1 } }),
            button('list-databases', 'List databases', listDatabases, !hasKey || !trimmed(form.neonBranchId)),
          ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects on its own (the driver is inside the extension). dbt uses the dbt-postgres adapter (Settings > dbt Core), always on the direct host.',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(normalize(form)),
              disabled: isTesting || !required,
              sx: { alignSelf: 'flex-start' },
            },
            isTesting ? 'Testing (a suspended compute may take a few seconds)...' : 'Test Connection',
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
            accentColor: '#0F766E',
            Form: NeonForm,
            listDetails: (conn) => `${conn.host}${conn.pooled ? ' (pooled)' : ''}/${conn.database || 'neondb'}`,
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) => {
              if (field === 'dbname') return conn.database || 'neondb';
              if (field === 'schema') return conn.schema || 'public';
              return '';
            },
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      internals: { storeLogin, emptyConnection, normalize, parseConnectionString, pooledHostOf, directHostOf, isPooledHost },
    };
  },
);
