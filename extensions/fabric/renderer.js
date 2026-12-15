// UI half of the Microsoft Fabric extension: the tile, form and icon of a
// Fabric Data Warehouse connection. A plain script in AMD shape, written
// without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'dbt-studio.fabric',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'fabric',
      displayName: 'Microsoft Fabric',
      aliases: ['fabric-warehouse'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'bracket', folding: 'none', limit: 'top' } },
      lineageDialect: 'tsql',
    };

    // A plain database icon with the label under it (not Microsoft's logo).
    const icon = `data:image/svg+xml;utf8,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">' +
        '<g fill="none" stroke="#117865" stroke-width="3">' +
        '<ellipse cx="24" cy="9" rx="15" ry="5"/>' +
        '<path d="M9 9v18c0 2.8 6.7 5 15 5s15-2.2 15-5V9"/>' +
        '<path d="M9 18c0 2.8 6.7 5 15 5s15-2.2 15-5"/></g>' +
        '<text x="24" y="45" text-anchor="middle" font-family="Arial,sans-serif" ' +
        'font-size="11" font-weight="700" fill="#117865">FABRIC</text></svg>',
    )}`;

    // Writes the user name and password to Studio's keystore under the
    // connection's name (an empty one is removed), and the warehouse and
    // schema as connection fields, so dbt and the Rosetta CLI find them.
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

    const AUTH_OPTIONS = [
      { value: 'entra-interactive', label: 'Microsoft Entra ID: sign in in the browser (MFA)' },
      { value: 'entra-service-principal', label: 'Microsoft Entra ID: service principal' },
      { value: 'entra-cli', label: 'Azure CLI (az login)' },
      { value: 'entra-default', label: 'Default credential (environment, managed identity, Azure CLI)' },
      { value: 'entra-password', label: 'Microsoft Entra ID: user and password (no MFA)' },
    ];

    const TENANT = { name: 'tenantId', label: 'Tenant ID', helperText: 'Optional: your organization\'s tenant' };

    // The sign-in fields of each method, in order. A service principal's
    // client id and secret are kept as username and password, so they go
    // to Studio's keystore like other secrets.
    const AUTH_FIELDS = {
      'entra-interactive': [
        {
          name: 'username',
          label: 'Account',
          helperText: 'Optional: you@yourcompany.com picks the account in the browser',
        },
        TENANT,
      ],
      'entra-service-principal': [
        { name: 'tenantId', label: 'Tenant ID', required: true },
        { name: 'username', label: 'Client ID', required: true, helperText: 'The app (client) ID of the app registration' },
        { name: 'password', label: 'Client secret', type: 'password', required: true },
      ],
      'entra-cli': [TENANT],
      'entra-default': [
        {
          name: 'clientId',
          label: 'Managed identity client ID',
          helperText: 'Optional: only for a user-assigned managed identity',
        },
        TENANT,
      ],
      'entra-password': [
        { name: 'username', label: 'User', required: true, helperText: 'you@yourcompany.com, an account without MFA' },
        { name: 'password', label: 'Password', type: 'password' },
        TENANT,
      ],
    };

    const SERVER_FIELDS = [
      {
        name: 'host',
        label: 'SQL connection string',
        required: true,
        helperText: 'From the warehouse\'s Settings > SQL endpoint: xxxx.datawarehouse.fabric.microsoft.com',
      },
      { name: 'database', label: 'Warehouse', required: true, helperText: 'The warehouse name (the database)' },
      { name: 'schema', label: 'Schema', helperText: 'Default schema; dbt builds models here (dbo if empty)' },
    ];

    const ADVANCED_FIELDS = [
      { name: 'port', label: 'Port', helperText: '1433 by default' },
      {
        name: 'clientId',
        label: 'Client ID of your own app (browser and password sign-in)',
        helperText: 'Optional: leave empty to sign in with the Azure CLI\'s public client',
        only: ['entra-interactive', 'entra-password'],
      },
      {
        name: 'odbcDriver',
        label: 'ODBC driver (for dbt-fabric before 1.10)',
        helperText: 'Leave empty: dbt-fabric 1.10 and later bring their own driver.',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'fabric',
      name: name || '',
      host: '',
      port: 1433,
      database: '',
      schema: 'dbo',
      workspace: '',
      authType: 'entra-interactive',
      username: '',
      password: '',
      tenantId: '',
      clientId: '',
      odbcDriver: '',
    });

    // Set by activate: how the form asks the main half for warehouses.
    let ipc = null;

    const pickLabel = (item) =>
      `${item.workspace} / ${item.name}${item.kind === 'lakehouse' ? ' (Lakehouse SQL endpoint, read-only)' : ''}`;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const FabricForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'fabric' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
      const [found, setFound] = React.useState(null);
      const [listing, setListing] = React.useState(false);

      // Studio's keystore, where dbt reads the login (db-user-<name>,
      // db-password-<name>). Missing on Studio builds without it.
      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const [isStoring, setIsStoring] = React.useState(false);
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
          setStatus(
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: 'The warehouse did not answer SELECT 1.' },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const change = (field, value) => {
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const set = (field) => (event) => change(field, event.target.value);

      const authType = AUTH_FIELDS[form.authType] ? form.authType : 'entra-interactive';
      const authFields = AUTH_FIELDS[authType];
      const keeps = (field) => authFields.some((spec) => spec.name === field);

      const toSave = () => ({
        ...form,
        type: 'fabric',
        authType,
        host: String(form.host || '').trim(),
        port: Number(form.port) || 1433,
        database: String(form.database || '').trim(),
        schema: String(form.schema || '').trim() || 'dbo',
        workspace: String(form.workspace || '').trim(),
        // Only what the chosen sign-in uses is kept.
        username: keeps('username') ? String(form.username || '').trim() : '',
        password: keeps('password') ? form.password || '' : '',
        tenantId: keeps('tenantId') ? String(form.tenantId || '').trim() : '',
        clientId:
          keeps('clientId') || ['entra-interactive', 'entra-password'].includes(authType)
            ? String(form.clientId || '').trim()
            : '',
      });

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        // Put the login where Studio reads it before a dbt or Rosetta command,
        // as Studio's own forms do on save.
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

      // Signs in and lists the warehouses the account can see, in the
      // workspace named in the form or in all of them.
      const listWarehouses = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('fabric:list-warehouses', toSave(), String(form.workspace || '').trim());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list warehouses: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setFound(answer.items);
            if (!answer.items.length) {
              setStatus({ severity: 'warning', text: 'No warehouse found for this account.' });
            }
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list warehouses: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      const pick = (event) => {
        const item = (found || []).find((candidate) => candidate.id === event.target.value);
        if (!item) return;
        setStatus(null);
        setForm((previous) => ({ ...previous, host: item.host, database: item.name, workspace: item.workspace }));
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

      const required = [...SERVER_FIELDS, ...authFields].every(
        (spec) => !spec.required || String(form[spec.name] || '').trim(),
      );
      const picked = (found || []).find((item) => item.host === form.host && item.name === form.database);

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Microsoft Fabric Connection',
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
            { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
            ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          ...authFields.map(renderField),
          h(Mui.Divider, { key: 'find-divider' }, 'Warehouse'),
          h(
            Mui.Box,
            { key: 'find', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            h(Mui.TextField, {
              label: 'Workspace',
              value: form.workspace || '',
              onChange: set('workspace'),
              size: 'small',
              sx: { flex: 1 },
              helperText: 'Optional: leave empty to look in every workspace',
            }),
            h(
              Mui.Button,
              {
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listWarehouses,
                disabled: !ipc || listing,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Signing in...' : 'Find warehouses',
            ),
          ),
          found &&
            found.length > 0 &&
            h(
              Mui.TextField,
              {
                key: 'pick',
                select: true,
                label: 'Pick a warehouse',
                value: picked ? picked.id : '',
                onChange: pick,
                size: 'small',
                helperText: 'Fills in the SQL connection string and the warehouse',
              },
              ...found.map((item) => h(Mui.MenuItem, { key: item.id, value: item.id }, pickLabel(item))),
            ),
          ...SERVER_FIELDS.map(renderField),
          h(
            Mui.Button,
            {
              key: 'advanced-toggle',
              type: 'button',
              size: 'small',
              onClick: () => setShowAdvanced((open) => !open),
              sx: { alignSelf: 'flex-start' },
            },
            showAdvanced ? 'Hide advanced settings' : 'Advanced settings',
          ),
          ...(showAdvanced
            ? ADVANCED_FIELDS.filter((spec) => !spec.only || spec.only.includes(authType)).map(renderField)
            : []),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects on its own. dbt also needs the dbt-fabric adapter (Settings > dbt Core). ' +
              'dbt builds models in a Warehouse; a Lakehouse SQL analytics endpoint is read-only.',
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
      // For the tests.
      internals: { storeLogin, AUTH_FIELDS },
      activate(api) {
        ipc = api.ipc || null;
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#117865',
            Form: FabricForm,
            listDetails: (conn) =>
              `${conn.workspace ? `${conn.workspace} / ` : ''}${conn.database || ''}${
                conn.schema ? ` (${conn.schema})` : ''
              } on ${String(conn.host || '').split('.')[0] || 'Fabric'}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) =>
              field === 'dbname' ? conn.database || '' : conn[field] == null ? '' : String(conn[field]),
          },
        });
      },
      deactivate() {
        ipc = null;
      },
    };
  },
);
