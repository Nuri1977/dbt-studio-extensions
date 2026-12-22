// node-firebird 2.28.0 (Copyright Henri Gourvest and contributors, Mozilla Public License 2.0), bundled for the Rosetta Studio Firebird extension. Source: https://github.com/hgourvest/node-firebird and the npm package node-firebird@2.28.0. Rebuilt by .build/build.mjs; do not edit. See LICENSES.md.
var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};

// node_modules/node-firebird/lib/wire/const.js
var require_const = __commonJS({
  "node_modules/node-firebird/lib/wire/const.js"(exports2, module2) {
    "use strict";
    var defaultOptions = {
      DEFAULT_HOST: "127.0.0.1",
      DEFAULT_PORT: 3050,
      DEFAULT_USER: "SYSDBA",
      DEFAULT_PASSWORD: "masterkey",
      DEFAULT_LOWERCASE_KEYS: false,
      DEFAULT_PAGE_SIZE: 4096,
      DEFAULT_SVC_NAME: "service_mgr",
      DEFAULT_ENCODING: "utf8",
      DEFAULT_FETCHSIZE: 200,
      // op_fetch row count (p_sqldata_messages) is an unsigned 16-bit wire field
      MAX_FETCHSIZE: 65535
    };
    var buffer = {
      MAX_BUFFER_SIZE: 8192
    };
    var int = {
      MAX_INT: Math.pow(2, 31) - 1,
      MIN_INT: -Math.pow(2, 31)
    };
    var numericMode = {
      NUMERIC_MODE_LOSSY: "lossy",
      NUMERIC_MODE_SAFE: "safe",
      NUMERIC_MODE_STRING: "string"
    };
    var op = {
      op_void: 0,
      // Packet has been voided
      op_connect: 1,
      // Connect to remote server
      op_exit: 2,
      // Remote end has exitted
      op_accept: 3,
      // Server accepts connection
      op_reject: 4,
      // Server rejects connection
      op_disconnect: 6,
      // Connect is going away
      op_response: 9,
      // Generic response block
      // Full context server operations
      op_attach: 19,
      // Attach database
      op_create: 20,
      // Create database
      op_detach: 21,
      // Detach database
      op_compile: 22,
      // Request based operations
      op_start: 23,
      op_start_and_send: 24,
      op_send: 25,
      op_receive: 26,
      op_unwind: 27,
      // apparently unused, see protocol.cpp's case op_unwind
      op_release: 28,
      op_transaction: 29,
      // Transaction operations
      op_commit: 30,
      op_rollback: 31,
      op_prepare: 32,
      op_reconnect: 33,
      op_create_blob: 34,
      // Blob operations
      op_open_blob: 35,
      op_get_segment: 36,
      op_put_segment: 37,
      op_cancel_blob: 38,
      op_close_blob: 39,
      op_info_database: 40,
      // Information services
      op_info_request: 41,
      op_info_transaction: 42,
      op_info_blob: 43,
      op_batch_segments: 44,
      // Put a bunch of blob segments
      op_que_events: 48,
      // Que event notification request
      op_cancel_events: 49,
      // Cancel event notification request
      op_commit_retaining: 50,
      // Commit retaining (what else)
      op_prepare2: 51,
      // Message form of prepare
      op_event: 52,
      // Completed event request (asynchronous)
      op_connect_request: 53,
      // Request to establish connection
      op_aux_connect: 54,
      // Establish auxiliary connection
      op_ddl: 55,
      // DDL call
      op_open_blob2: 56,
      op_create_blob2: 57,
      op_get_slice: 58,
      op_put_slice: 59,
      op_slice: 60,
      // Successful response to op_get_slice
      op_seek_blob: 61,
      // Blob seek operation
      // DSQL operations
      op_allocate_statement: 62,
      // allocate a statment handle
      op_execute: 63,
      // execute a prepared statement
      op_exec_immediate: 64,
      // execute a statement
      op_fetch: 65,
      // fetch a record
      op_fetch_response: 66,
      // response for record fetch
      op_free_statement: 67,
      // free a statement
      op_prepare_statement: 68,
      // prepare a statement
      op_set_cursor: 69,
      // set a cursor name
      op_info_sql: 70,
      op_dummy: 71,
      // dummy packet to detect loss of client
      op_response_piggyback: 72,
      // response block for piggybacked messages
      op_start_and_receive: 73,
      op_start_send_and_receive: 74,
      op_exec_immediate2: 75,
      // execute an immediate statement with msgs
      op_execute2: 76,
      // execute a statement with msgs
      op_insert: 77,
      op_sql_response: 78,
      // response from execute, exec immed, insert
      op_transact: 79,
      op_transact_response: 80,
      op_drop_database: 81,
      op_service_attach: 82,
      op_service_detach: 83,
      op_service_info: 84,
      op_service_start: 85,
      op_rollback_retaining: 86,
      op_partial: 89,
      // packet is not complete - delay processing
      op_trusted_auth: 90,
      op_cancel: 91,
      op_cont_auth: 92,
      op_ping: 93,
      op_accept_data: 94,
      // Server accepts connection and returns some data to client
      op_abort_aux_connection: 95,
      // Async operation - stop waiting for async connection to arrive
      op_crypt: 96,
      op_crypt_key_callback: 97,
      op_cond_accept: 98,
      // Server accepts connection, returns some data to client
      // and asks client to continue authentication before attach call
      op_batch_create: 99,
      // Create a statement batch (protocol 16+)
      op_batch_msg: 100,
      // Add a bunch of messages to the batch
      op_batch_exec: 101,
      // Execute the batch; server answers with op_batch_cs
      op_batch_rls: 102,
      // Release the batch
      op_batch_cs: 103,
      // Batch completion state (response to op_batch_exec)
      op_batch_cancel: 109,
      // Cancel the batch
      op_batch_sync: 110,
      // Wait for batch processing
      op_info_batch: 111,
      op_fetch_scroll: 112,
      op_info_cursor: 113,
      op_inline_blob: 114
    };
    var dsql = {
      DSQL_close: 1,
      DSQL_drop: 2,
      DSQL_unprepare: 4
      // >: 2.5
    };
    var batch = {
      BATCH_VERSION1: 1,
      BATCH_TAG_MULTIERROR: 1,
      // continue after per-record errors
      BATCH_TAG_RECORD_COUNTS: 2,
      // return per-record update counts
      BATCH_TAG_BUFFER_BYTES_SIZE: 3,
      // server-side batch buffer limit
      BATCH_TAG_BLOB_POLICY: 4,
      BATCH_TAG_DETAILED_ERRORS: 5,
      // max detailed status vectors returned
      BATCH_BLOB_NONE: 0
    };
    var cancelKind = {
      fb_cancel_disable: 1,
      // disable execution of fb_cancel_raise requests
      fb_cancel_enable: 2,
      // re-enable delivery of cancel requests
      fb_cancel_raise: 3,
      // cancel the operation currently executing on the attachment
      fb_cancel_abort: 4
      // forcibly abort the attachment's current activity
    };
    var fetchOp = {
      fetch_next: 0,
      fetch_prior: 1,
      fetch_first: 2,
      fetch_last: 3,
      fetch_absolute: 4,
      fetch_relative: 5
    };
    var iscError = {
      isc_sqlerr: 335544436,
      isc_arg_end: 0,
      // end of argument list
      isc_arg_gds: 1,
      // generic DSRI status value
      isc_arg_string: 2,
      // string argument
      isc_arg_cstring: 3,
      // count & string argument
      isc_arg_number: 4,
      // numeric argument (long)
      isc_arg_interpreted: 5,
      // interpreted status code (string)
      isc_arg_unix: 7,
      // UNIX error code
      isc_arg_next_mach: 15,
      // NeXT/Mach error code
      isc_arg_win32: 17,
      // Win32 error code
      isc_arg_warning: 18,
      // warning argument
      isc_arg_sql_state: 19
      // SQLSTATE
    };
    var connect = {
      CONNECT_VERSION2: 2,
      CONNECT_VERSION3: 3,
      ARCHITECTURE_GENERIC: 1
    };
    var FB_PROTOCOL_FLAG = 32768;
    var protocol = {
      // Protocol 10 includes support for warnings and removes the requirement for
      // encoding and decoding status codes
      PROTOCOL_VERSION10: 10,
      // Since protocol 11 we must be separated from Borland Interbase.
      // Therefore always set highmost bit in protocol version to 1.
      // For unsigned protocol version this does not break version's compare.
      FB_PROTOCOL_FLAG,
      FB_PROTOCOL_MASK: ~FB_PROTOCOL_FLAG & 65535,
      // Protocol 11 has support for user authentication related
      // operations (op_update_account_info, op_authenticate_user and
      // op_trusted_auth). When specific operation is not supported,
      // we say "sorry".
      PROTOCOL_VERSION11: FB_PROTOCOL_FLAG | 11,
      // Protocol 12 has support for asynchronous call op_cancel.
      // Currently implemented asynchronously only for TCP/IP.
      PROTOCOL_VERSION12: FB_PROTOCOL_FLAG | 12,
      // Protocol 13 has support for authentication plugins (op_cont_auth).
      PROTOCOL_VERSION13: FB_PROTOCOL_FLAG | 13,
      // Protocol 14 has support for wire encryption.
      PROTOCOL_VERSION14: FB_PROTOCOL_FLAG | 14,
      // Protocol 15 has support for conditional accept with early wire encryption.
      PROTOCOL_VERSION15: FB_PROTOCOL_FLAG | 15,
      // Protocol 16 has support for statement timeouts, DECFLOAT data types,
      // and extended metadata identifiers (up to 63 characters).
      // Introduced in Firebird 4.0.
      PROTOCOL_VERSION16: FB_PROTOCOL_FLAG | 16,
      // Protocol 17 continues Firebird 4.0 enhancements.
      PROTOCOL_VERSION17: FB_PROTOCOL_FLAG | 17,
      // Protocol 18 includes support for fetches from scrollable cursors.
      // Introduced in Firebird 5.0.
      PROTOCOL_VERSION18: FB_PROTOCOL_FLAG | 18,
      // Protocol 19 includes support for Inline BLOBs.
      // Introduced in Firebird 5.0.3.
      PROTOCOL_VERSION19: FB_PROTOCOL_FLAG | 19,
      // Protocol 20 includes support for SQL Schemas and Named Arguments.
      // Introduced in Firebird 6.0.
      PROTOCOL_VERSION20: FB_PROTOCOL_FLAG | 20
    };
    var acceptType = {
      ptype_rpc: 2,
      // Simple remote procedure call
      ptype_batch_send: 3,
      // Batch sends, no asynchrony
      ptype_out_of_band: 4,
      // Batch sends w/ out of band notification
      ptype_lazy_send: 5,
      // Deferred packets delivery;
      ptype_mask: 255,
      // Mask - up to 255 types of protocol
      pflag_compress: 256
      // Turn on compression if possible
    };
    var SUPPORTED_PROTOCOL = [
      [protocol.PROTOCOL_VERSION10, connect.ARCHITECTURE_GENERIC, acceptType.ptype_rpc, acceptType.ptype_batch_send, 1],
      [protocol.PROTOCOL_VERSION11, connect.ARCHITECTURE_GENERIC, acceptType.ptype_lazy_send, acceptType.ptype_lazy_send, 2],
      [protocol.PROTOCOL_VERSION12, connect.ARCHITECTURE_GENERIC, acceptType.ptype_lazy_send, acceptType.ptype_lazy_send, 3],
      [protocol.PROTOCOL_VERSION13, connect.ARCHITECTURE_GENERIC, acceptType.ptype_lazy_send, acceptType.ptype_lazy_send, 4],
      [protocol.PROTOCOL_VERSION14, connect.ARCHITECTURE_GENERIC, acceptType.ptype_lazy_send, acceptType.ptype_lazy_send, 5],
      [protocol.PROTOCOL_VERSION15, connect.ARCHITECTURE_GENERIC, acceptType.ptype_lazy_send, acceptType.ptype_lazy_send, 6],
      [protocol.PROTOCOL_VERSION16, connect.ARCHITECTURE_GENERIC, acceptType.ptype_lazy_send, acceptType.ptype_lazy_send, 7],
      [protocol.PROTOCOL_VERSION17, connect.ARCHITECTURE_GENERIC, acceptType.ptype_lazy_send, acceptType.ptype_lazy_send, 8],
      [protocol.PROTOCOL_VERSION18, connect.ARCHITECTURE_GENERIC, acceptType.ptype_lazy_send, acceptType.ptype_lazy_send, 9],
      [protocol.PROTOCOL_VERSION19, connect.ARCHITECTURE_GENERIC, acceptType.ptype_lazy_send, acceptType.ptype_lazy_send, 10],
      [protocol.PROTOCOL_VERSION20, connect.ARCHITECTURE_GENERIC, acceptType.ptype_lazy_send, acceptType.ptype_lazy_send, 11]
    ];
    var authPlugin = {
      AUTH_PLUGIN_LEGACY: "Legacy_Auth",
      AUTH_PLUGIN_SRP: "Srp",
      AUTH_PLUGIN_SRP256: "Srp256",
      AUTH_PLUGIN_SRP384: "Srp384",
      AUTH_PLUGIN_SRP512: "Srp512"
    };
    var authOptions = {
      AUTH_PLUGIN_LIST: [
        authPlugin.AUTH_PLUGIN_SRP512,
        authPlugin.AUTH_PLUGIN_SRP384,
        authPlugin.AUTH_PLUGIN_SRP256,
        authPlugin.AUTH_PLUGIN_SRP,
        authPlugin.AUTH_PLUGIN_LEGACY
      ],
      AUTH_PLUGIN_SRP_LIST: [
        authPlugin.AUTH_PLUGIN_SRP512,
        authPlugin.AUTH_PLUGIN_SRP384,
        authPlugin.AUTH_PLUGIN_SRP256,
        authPlugin.AUTH_PLUGIN_SRP
      ],
      LEGACY_AUTH_SALT: "9z",
      WIRE_CRYPT_DISABLE: 0,
      WIRE_CRYPT_ENABLE: 1,
      WIRE_CRYPT_REQUIRED: 2
    };
    var sqlType = {
      SQL_TEXT: 452,
      // Array of char
      SQL_VARYING: 448,
      SQL_SHORT: 500,
      SQL_LONG: 496,
      SQL_FLOAT: 482,
      SQL_DOUBLE: 480,
      SQL_D_FLOAT: 530,
      SQL_TIMESTAMP: 510,
      SQL_BLOB: 520,
      SQL_ARRAY: 540,
      SQL_QUAD: 550,
      SQL_TYPE_TIME: 560,
      SQL_TYPE_DATE: 570,
      SQL_INT64: 580,
      SQL_INT128: 32752,
      // >= 4.0
      SQL_TIMESTAMP_TZ: 32754,
      // >= 4.0 - timestamp with time zone
      SQL_TIMESTAMP_TZ_EX: 32748,
      // >= 4.0 - extended timestamp with time zone
      SQL_TIME_TZ: 32756,
      // >= 4.0 - time with time zone
      SQL_TIME_TZ_EX: 32750,
      // >= 4.0 - extended time with time zone
      SQL_DEC16: 32760,
      // >= 4.0 - DECFLOAT(16) - 8 bytes, IEEE 754 Decimal64
      SQL_DEC34: 32762,
      // >= 4.0 - DECFLOAT(34) - 16 bytes, IEEE 754 Decimal128
      SQL_BOOLEAN: 32764,
      // >: 3.0
      SQL_NULL: 32766
      // >= 2.5
    };
    var blobType = {
      isc_blob_text: 1
    };
    var blr = {
      blr_text: 14,
      blr_text2: 15,
      blr_short: 7,
      blr_long: 8,
      blr_quad: 9,
      blr_float: 10,
      blr_double: 27,
      blr_d_float: 11,
      blr_timestamp: 35,
      blr_varying: 37,
      blr_varying2: 38,
      blr_blob: 261,
      blr_cstring: 40,
      blr_cstring2: 41,
      blr_blob_id: 45,
      blr_sql_date: 12,
      blr_sql_time: 13,
      blr_int64: 16,
      blr_int128: 26,
      // >: 4.0
      blr_dec64: 24,
      // >= 4.0 - DECFLOAT(16), IEEE 754 Decimal64
      blr_dec128: 25,
      // >= 4.0 - DECFLOAT(34), IEEE 754 Decimal128
      blr_time_tz: 29,
      // >= 4.0 - time with time zone
      blr_blob2: 17,
      // >: 2.0
      blr_domain_name: 18,
      // >: 2.1
      blr_domain_name2: 19,
      // >: 2.1
      blr_not_nullable: 20,
      // >: 2.1
      blr_column_name: 21,
      // >: 2.5
      blr_column_name2: 22,
      // >: 2.5
      blr_bool: 23,
      // >: 3.0
      blr_sql_time_tz: 28,
      // >: 4.0
      blr_timestamp_tz: 29,
      // >: 4.0
      blr_ex_time_tz: 30,
      // >: 4.0
      blr_ex_timestamp_tz: 31,
      // >: 4.0
      blr_version4: 4,
      blr_version5: 5,
      // dialect 3
      blr_eoc: 76,
      blr_end: 255,
      blr_assignment: 1,
      blr_begin: 2,
      blr_dcl_variable: 3,
      blr_message: 4
    };
    var dpb = {
      isc_dpb_version1: 1,
      isc_dpb_version2: 2,
      // >: FB30
      isc_dpb_cdd_pathname: 1,
      isc_dpb_allocation: 2,
      isc_dpb_journal: 3,
      isc_dpb_page_size: 4,
      isc_dpb_num_buffers: 5,
      isc_dpb_buffer_length: 6,
      isc_dpb_debug: 7,
      isc_dpb_garbage_collect: 8,
      isc_dpb_verify: 9,
      isc_dpb_sweep: 10,
      isc_dpb_enable_journal: 11,
      isc_dpb_disable_journal: 12,
      isc_dpb_dbkey_scope: 13,
      isc_dpb_number_of_users: 14,
      isc_dpb_trace: 15,
      isc_dpb_no_garbage_collect: 16,
      isc_dpb_damaged: 17,
      isc_dpb_license: 18,
      isc_dpb_sys_user_name: 19,
      isc_dpb_encrypt_key: 20,
      isc_dpb_activate_shadow: 21,
      isc_dpb_sweep_interval: 22,
      isc_dpb_delete_shadow: 23,
      isc_dpb_force_write: 24,
      isc_dpb_begin_log: 25,
      isc_dpb_quit_log: 26,
      isc_dpb_no_reserve: 27,
      isc_dpb_user_name: 28,
      isc_dpb_password: 29,
      isc_dpb_password_enc: 30,
      isc_dpb_sys_user_name_enc: 31,
      isc_dpb_interp: 32,
      isc_dpb_online_dump: 33,
      isc_dpb_old_file_size: 34,
      isc_dpb_old_num_files: 35,
      isc_dpb_old_file: 36,
      isc_dpb_old_start_page: 37,
      isc_dpb_old_start_seqno: 38,
      isc_dpb_old_start_file: 39,
      isc_dpb_old_dump_id: 41,
      isc_dpb_lc_messages: 47,
      isc_dpb_lc_ctype: 48,
      isc_dpb_cache_manager: 49,
      isc_dpb_shutdown: 50,
      isc_dpb_online: 51,
      isc_dpb_shutdown_delay: 52,
      isc_dpb_reserved: 53,
      isc_dpb_overwrite: 54,
      isc_dpb_sec_attach: 55,
      isc_dpb_connect_timeout: 57,
      isc_dpb_dummy_packet_interval: 58,
      isc_dpb_gbak_attach: 59,
      isc_dpb_sql_role_name: 60,
      isc_dpb_set_page_buffers: 61,
      isc_dpb_working_directory: 62,
      isc_dpb_sql_dialect: 63,
      isc_dpb_set_db_readonly: 64,
      isc_dpb_set_db_sql_dialect: 65,
      isc_dpb_gfix_attach: 66,
      isc_dpb_gstat_attach: 67,
      isc_dpb_set_db_charset: 68,
      isc_dpb_gsec_attach: 69,
      isc_dpb_address_path: 70,
      isc_dpb_process_id: 71,
      isc_dpb_no_db_triggers: 72,
      isc_dpb_trusted_auth: 73,
      isc_dpb_process_name: 74,
      isc_dpb_trusted_role: 75,
      isc_dpb_org_filename: 76,
      isc_dpb_utf8_filename: 77,
      isc_dpb_ext_call_depth: 78,
      isc_dpb_auth_block: 79,
      isc_dpb_client_version: 80,
      isc_dpb_remote_protocol: 81,
      isc_dpb_host_name: 82,
      isc_dpb_os_user: 83,
      isc_dpb_specific_auth_data: 84,
      isc_dpb_auth_plugin_list: 85,
      isc_dpb_auth_plugin_name: 86,
      isc_dpb_config: 87,
      isc_dpb_nolinger: 88,
      isc_dpb_reset_icu: 89,
      isc_dpb_map_attach: 90,
      isc_dpb_session_time_zone: 91,
      // Firebird 4.0
      isc_dpb_set_db_replica: 92,
      isc_dpb_set_bind: 93,
      isc_dpb_decfloat_round: 94,
      isc_dpb_decfloat_traps: 95,
      isc_dpb_clear_map: 96,
      // Firebird 5.0
      isc_dpb_upgrade_db: 97,
      isc_dpb_parallel_workers: 100,
      isc_dpb_worker_attach: 101,
      // Firebird 6.0
      // isc_dpb_owner sets the owner of a newly created database to a user
      // other than the connecting one (create only; requires superuser).
      isc_dpb_owner: 102,
      isc_dpb_max_blob_cache_size: 103,
      isc_dpb_max_inline_blob_size: 104,
      // Firebird 5.0.3+
      // isc_dpb_search_path sets the comma-separated ordered list of schema
      // names to search for unqualified object names (similar to PostgreSQL
      // search_path). CURRENT_SCHEMA is the first existing schema of the list.
      // Available on Protocol 20+ (Firebird 6.0).
      isc_dpb_search_path: 105
    };
    var cnct = {
      CNCT_user: 1,
      // User name
      CNCT_passwd: 2,
      // CNCT_ppo : 3, // Apollo person, project, organization. OBSOLETE.
      CNCT_host: 4,
      CNCT_group: 5,
      // Effective Unix group id
      CNCT_user_verification: 6,
      // Attach/create using this connection will use user verification
      CNCT_specific_data: 7,
      // Some data, needed for user verification on server
      CNCT_plugin_name: 8,
      // Name of plugin, which generated that data
      CNCT_login: 9,
      // Same data as isc_dpb_user_name
      CNCT_plugin_list: 10,
      // List of plugins, available on client
      CNCT_client_crypt: 11,
      // Client encyption level (DISABLED/ENABLED/REQUIRED)
      WIRE_CRYPT_DISABLED: 0,
      WIRE_CRYPT_ENABLED: 1,
      WIRE_CRYPT_REQUIRED: 2
    };
    var common = {
      isc_info_end: 1,
      isc_info_truncated: 2,
      isc_info_error: 3,
      isc_info_data_not_ready: 4,
      isc_info_length: 126,
      isc_info_flag_end: 127,
      fb_info_features: 141,
      // Firebird 4+: list of fb_feature_* bytes
      fb_info_parallel_workers: 149
    };
    var features = {
      fb_feature_multi_statements: 1,
      fb_feature_multi_transactions: 2,
      fb_feature_named_parameters: 3,
      // Firebird 6: DSQL parses :name itself
      fb_feature_session_reset: 4,
      fb_feature_read_consistency: 5,
      fb_feature_statement_timeout: 6,
      fb_feature_statement_long_life: 7
    };
    var tpb = {
      isc_tpb_version1: 1,
      isc_tpb_version3: 3,
      isc_tpb_consistency: 1,
      isc_tpb_concurrency: 2,
      isc_tpb_shared: 3,
      // < FB21
      isc_tpb_protected: 4,
      // < FB21
      isc_tpb_exclusive: 5,
      // < FB21
      isc_tpb_wait: 6,
      isc_tpb_nowait: 7,
      isc_tpb_read: 8,
      isc_tpb_write: 9,
      isc_tpb_lock_read: 10,
      isc_tpb_lock_write: 11,
      isc_tpb_verb_time: 12,
      isc_tpb_commit_time: 13,
      isc_tpb_ignore_limbo: 14,
      isc_tpb_read_committed: 15,
      isc_tpb_autocommit: 16,
      isc_tpb_rec_version: 17,
      isc_tpb_no_rec_version: 18,
      isc_tpb_restart_requests: 19,
      isc_tpb_no_auto_undo: 20,
      isc_tpb_lock_timeout: 21,
      // >= FB20
      isc_tpb_read_consistency: 22,
      // >= FB40
      isc_tpb_at_snapshot_number: 23,
      // >= FB40
      isc_tpb_auto_release_temp_blobid: 24,
      // >= FB50
      isc_tpb_lock_table_schema: 25
      // >= FB60
    };
    var transactionIsolation = {
      ISOLATION_READ_UNCOMMITTED: [tpb.isc_tpb_read_committed, tpb.isc_tpb_rec_version],
      ISOLATION_READ_COMMITTED: [tpb.isc_tpb_read_committed, tpb.isc_tpb_no_rec_version],
      ISOLATION_REPEATABLE_READ: [tpb.isc_tpb_concurrency],
      ISOLATION_SERIALIZABLE: [tpb.isc_tpb_consistency],
      ISOLATION_READ_COMMITTED_READ_ONLY: [tpb.isc_tpb_read_committed, tpb.isc_tpb_no_rec_version],
      ISOLATION_READ_COMMITTED_READ_CONSISTENCY: [tpb.isc_tpb_read_committed, tpb.isc_tpb_read_consistency]
    };
    var sqlInfo = {
      isc_info_sql_select: 4,
      isc_info_sql_bind: 5,
      isc_info_sql_num_variables: 6,
      isc_info_sql_describe_vars: 7,
      isc_info_sql_describe_end: 8,
      isc_info_sql_sqlda_seq: 9,
      isc_info_sql_message_seq: 10,
      isc_info_sql_type: 11,
      isc_info_sql_sub_type: 12,
      isc_info_sql_scale: 13,
      isc_info_sql_length: 14,
      isc_info_sql_null_ind: 15,
      isc_info_sql_field: 16,
      isc_info_sql_relation: 17,
      isc_info_sql_owner: 18,
      isc_info_sql_alias: 19,
      isc_info_sql_sqlda_start: 20,
      isc_info_sql_stmt_type: 21,
      isc_info_sql_get_plan: 22,
      isc_info_sql_records: 23,
      // per-verb row counts nested inside an isc_info_sql_records cluster
      // (inf_pub.h isc_info_req_*)
      isc_info_req_select_count: 13,
      isc_info_req_insert_count: 14,
      isc_info_req_update_count: 15,
      isc_info_req_delete_count: 16,
      isc_info_sql_batch_fetch: 24,
      isc_info_sql_relation_alias: 25,
      // >: 2.0
      isc_info_sql_explain_plan: 26,
      // >= 3.0
      // Firebird 6.0 (Protocol 20): schema name of the source relation for a
      // result-set column.  The server only sends this item when the column is
      // drawn from a named schema (i.e. not the legacy PUBLIC or unqualified).
      isc_info_sql_relation_schema: 33
    };
    var statementInfo = {
      isc_info_sql_stmt_select: 1,
      isc_info_sql_stmt_insert: 2,
      isc_info_sql_stmt_update: 3,
      isc_info_sql_stmt_delete: 4,
      isc_info_sql_stmt_ddl: 5,
      isc_info_sql_stmt_get_segment: 6,
      isc_info_sql_stmt_put_segment: 7,
      isc_info_sql_stmt_exec_procedure: 8,
      isc_info_sql_stmt_start_trans: 9,
      isc_info_sql_stmt_commit: 10,
      isc_info_sql_stmt_rollback: 11,
      isc_info_sql_stmt_select_for_upd: 12,
      isc_info_sql_stmt_set_generator: 13,
      isc_info_sql_stmt_savepoint: 14
    };
    var DESCRIBE = [
      sqlInfo.isc_info_sql_stmt_type,
      sqlInfo.isc_info_sql_select,
      sqlInfo.isc_info_sql_describe_vars,
      sqlInfo.isc_info_sql_sqlda_seq,
      sqlInfo.isc_info_sql_type,
      sqlInfo.isc_info_sql_sub_type,
      sqlInfo.isc_info_sql_scale,
      sqlInfo.isc_info_sql_length,
      sqlInfo.isc_info_sql_field,
      sqlInfo.isc_info_sql_relation,
      sqlInfo.isc_info_sql_relation_alias,
      // FB 2.0+: query alias of the source relation (nestTables)
      //isc_info_sql_owner,
      sqlInfo.isc_info_sql_alias,
      sqlInfo.isc_info_sql_describe_end,
      sqlInfo.isc_info_sql_bind,
      sqlInfo.isc_info_sql_describe_vars,
      sqlInfo.isc_info_sql_sqlda_seq,
      sqlInfo.isc_info_sql_type,
      sqlInfo.isc_info_sql_sub_type,
      sqlInfo.isc_info_sql_scale,
      sqlInfo.isc_info_sql_length,
      sqlInfo.isc_info_sql_describe_end
    ];
    var DESCRIBE_WITH_SCHEMA = [
      sqlInfo.isc_info_sql_stmt_type,
      sqlInfo.isc_info_sql_select,
      sqlInfo.isc_info_sql_describe_vars,
      sqlInfo.isc_info_sql_sqlda_seq,
      sqlInfo.isc_info_sql_type,
      sqlInfo.isc_info_sql_sub_type,
      sqlInfo.isc_info_sql_scale,
      sqlInfo.isc_info_sql_length,
      sqlInfo.isc_info_sql_field,
      sqlInfo.isc_info_sql_relation,
      sqlInfo.isc_info_sql_relation_schema,
      // FB 6.0: schema of source relation
      sqlInfo.isc_info_sql_relation_alias,
      // query alias of the source relation (nestTables)
      //isc_info_sql_owner,
      sqlInfo.isc_info_sql_alias,
      sqlInfo.isc_info_sql_describe_end,
      sqlInfo.isc_info_sql_bind,
      sqlInfo.isc_info_sql_describe_vars,
      sqlInfo.isc_info_sql_sqlda_seq,
      sqlInfo.isc_info_sql_type,
      sqlInfo.isc_info_sql_sub_type,
      sqlInfo.isc_info_sql_scale,
      sqlInfo.isc_info_sql_length,
      // Firebird 6 (#9204): the name of a :name parameter. Empty for "?"
      // and on servers without server-side named parameters.
      sqlInfo.isc_info_sql_field,
      sqlInfo.isc_info_sql_describe_end
    ];
    var RECORDS_INFO = [
      sqlInfo.isc_info_sql_records
    ];
    var iscAction = {
      isc_action_svc_backup: 1,
      /* Starts database backup process on the server	*/
      isc_action_svc_restore: 2,
      /* Starts database restore process on the server */
      isc_action_svc_repair: 3,
      /* Starts database repair process on the server	*/
      isc_action_svc_add_user: 4,
      /* Adds	a new user to the security database	*/
      isc_action_svc_delete_user: 5,
      /* Deletes a user record from the security database	*/
      isc_action_svc_modify_user: 6,
      /* Modifies	a user record in the security database */
      isc_action_svc_display_user: 7,
      /* Displays	a user record from the security	database */
      isc_action_svc_properties: 8,
      /* Sets	database properties	*/
      isc_action_svc_add_license: 9,
      /* Adds	a license to the license file */
      isc_action_svc_remove_license: 10,
      /* Removes a license from the license file */
      isc_action_svc_db_stats: 11,
      /* Retrieves database statistics */
      isc_action_svc_get_ib_log: 12,
      /* Retrieves the InterBase log file	from the server	*/
      isc_action_svc_get_fb_log: 12,
      // isc_action_svc_get_ib_log, /* Retrieves the Firebird log file	from the server	*/
      isc_action_svc_nbak: 20,
      /* start nbackup */
      isc_action_svc_nrest: 21,
      /* start nrestore */
      isc_action_svc_trace_start: 22,
      isc_action_svc_trace_stop: 23,
      isc_action_svc_trace_suspend: 24,
      isc_action_svc_trace_resume: 25,
      isc_action_svc_trace_list: 26
    };
    var service = {
      isc_spb_prp_page_buffers: 5,
      isc_spb_prp_sweep_interval: 6,
      isc_spb_prp_shutdown_db: 7,
      isc_spb_prp_deny_new_attachments: 9,
      isc_spb_prp_deny_new_transactions: 10,
      isc_spb_prp_reserve_space: 11,
      isc_spb_prp_write_mode: 12,
      isc_spb_prp_access_mode: 13,
      isc_spb_prp_set_sql_dialect: 14,
      isc_spb_num_att: 5,
      isc_spb_num_db: 6,
      // SHUTDOWN OPTION FOR 2.0
      isc_spb_prp_force_shutdown: 41,
      isc_spb_prp_attachments_shutdown: 42,
      isc_spb_prp_transactions_shutdown: 43,
      isc_spb_prp_shutdown_mode: 44,
      isc_spb_prp_online_mode: 45,
      isc_spb_prp_sm_normal: 0,
      isc_spb_prp_sm_multi: 1,
      isc_spb_prp_sm_single: 2,
      isc_spb_prp_sm_full: 3,
      // WRITE_MODE_PARAMETERS
      isc_spb_prp_wm_async: 37,
      isc_spb_prp_wm_sync: 38,
      // ACCESS_MODE_PARAMETERS
      isc_spb_prp_am_readonly: 39,
      isc_spb_prp_am_readwrite: 40,
      // RESERVE_SPACE_PARAMETERS
      isc_spb_prp_res_use_full: 35,
      isc_spb_prp_res: 36,
      // Option Flags
      isc_spb_prp_activate: 256,
      isc_spb_prp_db_online: 512
    };
    var serviceInfo = {
      isc_info_svc_svr_db_info: 50,
      /* Retrieves the number	of attachments and databases */
      isc_info_svc_get_license: 51,
      /* Retrieves all license keys and IDs from the license file	*/
      isc_info_svc_get_license_mask: 52,
      /* Retrieves a bitmask representing	licensed options on	the	server */
      isc_info_svc_get_config: 53,
      /* Retrieves the parameters	and	values for IB_CONFIG */
      isc_info_svc_version: 54,
      /* Retrieves the version of	the	services manager */
      isc_info_svc_server_version: 55,
      /* Retrieves the version of	the	InterBase server */
      isc_info_svc_implementation: 56,
      /* Retrieves the implementation	of the InterBase server	*/
      isc_info_svc_capabilities: 57,
      /* Retrieves a bitmask representing	the	server's capabilities */
      isc_info_svc_user_dbpath: 58,
      /* Retrieves the path to the security database in use by the server	*/
      isc_info_svc_get_env: 59,
      /* Retrieves the setting of	$INTERBASE */
      isc_info_svc_get_env_lock: 60,
      /* Retrieves the setting of	$INTERBASE_LCK */
      isc_info_svc_get_env_msg: 61,
      /* Retrieves the setting of	$INTERBASE_MSG */
      isc_info_svc_line: 62,
      /* Retrieves 1 line	of service output per call */
      isc_info_svc_to_eof: 63,
      /* Retrieves as much of	the	server output as will fit in the supplied buffer */
      isc_info_svc_timeout: 64,
      /* Sets	/ signifies	a timeout value	for	reading	service	information	*/
      isc_info_svc_get_licensed_users: 65,
      /* Retrieves the number	of users licensed for accessing	the	server */
      isc_info_svc_limbo_trans: 66,
      /* Retrieve	the	limbo transactions */
      isc_info_svc_running: 67,
      /* Checks to see if	a service is running on	an attachment */
      isc_info_svc_get_users: 68,
      /* Returns the user	information	from isc_action_svc_display_users */
      isc_info_svc_stdin: 78
    };
    var spb = {
      isc_spb_version1: 1,
      isc_spb_current_version: 2,
      isc_spb_version: 2,
      // isc_spb_current_version,
      isc_spb_user_name: dpb.isc_dpb_user_name,
      isc_spb_sys_user_name: dpb.isc_dpb_sys_user_name,
      isc_spb_sys_user_name_enc: dpb.isc_dpb_sys_user_name_enc,
      isc_spb_password: dpb.isc_dpb_password,
      isc_spb_password_enc: dpb.isc_dpb_password_enc,
      isc_spb_command_line: 105,
      isc_spb_dbname: 106,
      isc_spb_verbose: 107,
      isc_spb_options: 108
    };
    var serviceBackup = {
      isc_spb_bkp_file: 5,
      isc_spb_bkp_factor: 6,
      isc_spb_bkp_length: 7,
      isc_spb_bkp_skip_data: 8,
      // Firebird 3+: regex of tables whose data is skipped
      isc_spb_bkp_stat: 15,
      // Firebird 4+: statistics columns, e.g. 'TDRW'
      isc_spb_bkp_keyholder: 16,
      // Firebird 4+: encrypted backups
      isc_spb_bkp_keyname: 17,
      isc_spb_bkp_crypt: 18,
      isc_spb_bkp_include_data: 19,
      // Firebird 4+: regex of tables whose data is kept
      isc_spb_bkp_skip_schema_data: 22,
      // Firebird 6+: regex of schemas whose data is skipped
      isc_spb_bkp_include_schema_data: 23,
      // Firebird 6+
      isc_spb_bkp_ignore_checksums: 1,
      isc_spb_bkp_ignore_limbo: 2,
      isc_spb_bkp_metadata_only: 4,
      isc_spb_bkp_no_garbage_collect: 8,
      isc_spb_bkp_old_descriptions: 16,
      isc_spb_bkp_non_transportable: 32,
      isc_spb_bkp_convert: 64,
      isc_spb_bkp_expand: 128,
      isc_spb_bkp_no_triggers: 32768,
      isc_spb_bkp_zip: 65536,
      // Firebird 4+
      isc_spb_bkp_direct_io: 131072,
      // Firebird 5+
      isc_spb_bkp_fast_path: 262144,
      // Firebird 6+: gbak FAST_PATH (service only)
      isc_spb_bkp_parallel_workers: 21,
      // nbackup
      isc_spb_nbk_level: 5,
      isc_spb_nbk_file: 6,
      isc_spb_nbk_direct: 7,
      isc_spb_nbk_no_triggers: 1
    };
    var serviceRestore = {
      isc_spb_res_buffers: 9,
      isc_spb_res_page_size: 10,
      isc_spb_res_length: 11,
      isc_spb_res_access_mode: 12,
      isc_spb_res_parallel_workers: 21,
      isc_spb_res_fix_fss_data: 13,
      isc_spb_res_fix_fss_metadata: 14,
      isc_spb_res_am_readonly: service.isc_spb_prp_am_readonly,
      isc_spb_res_am_readwrite: service.isc_spb_prp_am_readwrite,
      isc_spb_res_deactivate_idx: 256,
      isc_spb_res_no_shadow: 512,
      isc_spb_res_no_validity: 1024,
      isc_spb_res_one_at_a_time: 2048,
      isc_spb_res_replace: 4096,
      isc_spb_res_create: 8192,
      isc_spb_res_use_all_space: 16384,
      isc_spb_res_metadata_only: 4,
      // same bit as isc_spb_bkp_metadata_only
      isc_spb_res_skip_data: 8,
      isc_spb_res_stat: 15,
      isc_spb_res_keyholder: 16,
      isc_spb_res_keyname: 17,
      isc_spb_res_crypt: 18,
      isc_spb_res_include_data: 19,
      isc_spb_res_skip_schema_data: 22,
      isc_spb_res_include_schema_data: 23,
      isc_spb_res_direct_io: 131072,
      isc_spb_res_fast_path: 262144,
      isc_spb_res_ts_mapping_file: 24,
      // Firebird 6+: file of "tablespace path" lines
      isc_spb_res_ts_path: 25,
      // Firebird 6+: two clumps, tablespace name then path
      isc_spb_res_ts_org_paths: 524288
      // Firebird 6+: restore tablespaces to their original paths
    };
    var serviceRepair = {
      isc_spb_rpr_commit_trans: 15,
      isc_spb_rpr_rollback_trans: 34,
      isc_spb_rpr_recover_two_phase: 17,
      isc_spb_tra_id: 18,
      isc_spb_single_tra_id: 19,
      isc_spb_multi_tra_id: 20,
      isc_spb_tra_state: 21,
      isc_spb_tra_state_limbo: 22,
      isc_spb_tra_state_commit: 23,
      isc_spb_tra_state_rollback: 24,
      isc_spb_tra_state_unknown: 25,
      isc_spb_tra_host_site: 26,
      isc_spb_tra_remote_site: 27,
      isc_spb_tra_db_path: 28,
      isc_spb_tra_advise: 29,
      isc_spb_tra_advise_commit: 30,
      isc_spb_tra_advise_rollback: 31,
      isc_spb_tra_advise_unknown: 33,
      isc_spb_rpr_validate_db: 1,
      isc_spb_rpr_sweep_db: 2,
      isc_spb_rpr_mend_db: 4,
      isc_spb_rpr_list_limbo_trans: 8,
      isc_spb_rpr_check_db: 16,
      isc_spb_rpr_ignore_checksum: 32,
      isc_spb_rpr_kill_shadows: 64,
      isc_spb_rpr_full: 128,
      isc_spb_rpr_icu: 2048,
      isc_spb_rpr_par_workers: 52
    };
    var serviceSecurity = {
      isc_spb_sec_userid: 5,
      isc_spb_sec_groupid: 6,
      isc_spb_sec_username: 7,
      isc_spb_sec_password: 8,
      isc_spb_sec_groupname: 9,
      isc_spb_sec_firstname: 10,
      isc_spb_sec_middlename: 11,
      isc_spb_sec_lastname: 12,
      isc_spb_sec_admin: 13
    };
    var serviceLicence = {
      isc_spb_lic_key: 5,
      isc_spb_lic_id: 6,
      isc_spb_lic_desc: 7
    };
    var serviceStatistics = {
      isc_spb_sts_data_pages: 1,
      isc_spb_sts_db_log: 2,
      isc_spb_sts_hdr_pages: 4,
      isc_spb_sts_idx_pages: 8,
      isc_spb_sts_sys_relations: 16,
      isc_spb_sts_record_versions: 32,
      // Legacy option bit (gstat -t with no names). Firebird headers now define
      // isc_spb_sts_table as the string tag 64, exposed here as isc_spb_sts_table_name.
      isc_spb_sts_table: 64,
      isc_spb_sts_nocreation: 128,
      isc_spb_sts_encryption: 256,
      isc_spb_sts_user_tablespaces: 512,
      // Firebird 6+: gstat -ts without names
      isc_spb_sts_table_name: 64,
      // string: table names (gstat -t)
      isc_spb_sts_schema: 65,
      // Firebird 6+, string: schema names (gstat -sch)
      isc_spb_sts_tablespace: 66
      // Firebird 6+, string: tablespace names (gstat -ts)
    };
    var serviceTrace = {
      isc_spb_trc_id: 1,
      isc_spb_trc_name: 2,
      isc_spb_trc_cfg: 3
    };
    var Const = Object.freeze({
      ...acceptType,
      ...authPlugin,
      ...authOptions,
      ...blr,
      ...blobType,
      ...batch,
      ...buffer,
      ...cancelKind,
      ...cnct,
      ...common,
      ...features,
      ...connect,
      ...defaultOptions,
      DESCRIBE,
      DESCRIBE_WITH_SCHEMA,
      RECORDS_INFO,
      ...dpb,
      ...dsql,
      ...fetchOp,
      ...int,
      ...iscAction,
      ...iscError,
      ...numericMode,
      ...op,
      ...protocol,
      ...service,
      ...serviceBackup,
      ...serviceInfo,
      ...serviceLicence,
      ...serviceRestore,
      ...serviceRepair,
      ...serviceSecurity,
      ...serviceStatistics,
      ...serviceTrace,
      ...sqlInfo,
      ...sqlType,
      ...spb,
      ...statementInfo,
      SUPPORTED_PROTOCOL,
      ...tpb,
      ...transactionIsolation
    });
    module2.exports = Const;
  }
});

// node_modules/node-firebird/lib/callback.js
var require_callback = __commonJS({
  "node_modules/node-firebird/lib/callback.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.toError = toError;
    exports2.withPooledConnection = withPooledConnection;
    exports2.fromCallback = fromCallback;
    exports2.doError = doError;
    exports2.doCallback = doCallback;
    function toError(err) {
      if (err instanceof Error)
        return err;
      var error = new Error(err != null && typeof err === "object" && err.message ? err.message : String(err));
      if (err != null && typeof err === "object")
        Object.assign(error, err);
      return error;
    }
    async function withPooledConnection(getAsync, work) {
      const db = await getAsync();
      try {
        return await work(db);
      } finally {
        await new Promise(function(resolve) {
          db.detach(function() {
            resolve();
          });
        });
      }
    }
    function fromCallback(executor) {
      return new Promise(function(resolve, reject) {
        executor(function(err, result) {
          if (err)
            reject(toError(err));
          else
            resolve(result);
        });
      });
    }
    function doError(obj, callback) {
      if (callback)
        callback(obj);
    }
    function isError(obj) {
      return Boolean(obj != null && typeof obj === "object" && !Array.isArray(obj) && obj.status);
    }
    function doCallback(obj, callback) {
      if (!callback)
        return;
      if (obj instanceof Error) {
        callback(obj);
        return;
      }
      if (isError(obj)) {
        var error = new Error(obj.message);
        var status = obj.status && obj.status.length && obj.status[0] || {};
        error.gdscode = status.gdscode;
        error.gdsparams = status.params;
        callback(error);
        return;
      }
      callback(void 0, obj);
    }
  }
});

// node_modules/node-firebird/lib/ieee754-decimal.js
var require_ieee754_decimal = __commonJS({
  "node_modules/node-firebird/lib/ieee754-decimal.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.encodeDecimal64 = encodeDecimal64;
    exports2.decodeDecimal64 = decodeDecimal64;
    exports2.encodeDecimal128 = encodeDecimal128;
    exports2.decodeDecimal128 = decodeDecimal128;
    var DECIMAL64_DIGITS = 16;
    var DECIMAL64_BIAS = 398;
    var DECIMAL64_MAX_EXPONENT = 369;
    var DECIMAL64_MAX_BIASED_EXPONENT = 767;
    var DECIMAL64_MAX_COEFFICIENT = 9999999999999999n;
    var DECIMAL128_DIGITS = 34;
    var DECIMAL128_BIAS = 6176;
    var DECIMAL128_MAX_EXPONENT = 6111;
    var DECIMAL128_MAX_BIASED_EXPONENT = 12287;
    var DECIMAL128_MAX_COEFFICIENT = 9999999999999999999999999999999999n;
    var PLAIN_EXPONENT_LIMIT = 34;
    var DECIMAL64_INFINITY = 0x7800000000000000n;
    var DECIMAL64_NEG_INFINITY = 0xf800000000000000n;
    var DECIMAL64_NAN = 0x7c00000000000000n;
    var DECIMAL64_NEG_NAN = 0xfc00000000000000n;
    var DECIMAL64_SNAN = 0x7e00000000000000n;
    var DECIMAL64_NEG_SNAN = 0xfe00000000000000n;
    var TRIPLE_TO_DPD = new Uint16Array(1e3);
    var DPD_TO_TRIPLE = new Uint16Array(1024);
    (function initDpdTables() {
      for (let d0 = 0; d0 < 10; d0++) {
        const x3 = d0 >> 3 & 1, x2 = d0 >> 2 & 1, x1 = d0 >> 1 & 1, x0 = d0 & 1;
        for (let d1 = 0; d1 < 10; d1++) {
          const y3 = d1 >> 3 & 1, y2 = d1 >> 2 & 1, y1 = d1 >> 1 & 1, y0 = d1 & 1;
          for (let d2 = 0; d2 < 10; d2++) {
            const z3 = d2 >> 3 & 1, z2 = d2 >> 2 & 1, z1 = d2 >> 1 & 1, z0 = d2 & 1;
            const large = x3 << 2 | y3 << 1 | z3;
            let declet;
            switch (large) {
              case 0:
                declet = x2 << 9 | x1 << 8 | x0 << 7 | y2 << 6 | y1 << 5 | y0 << 4 | z2 << 2 | z1 << 1 | z0;
                break;
              case 1:
                declet = x2 << 9 | x1 << 8 | x0 << 7 | y2 << 6 | y1 << 5 | y0 << 4 | 8 | z0;
                break;
              case 2:
                declet = x2 << 9 | x1 << 8 | x0 << 7 | z2 << 6 | z1 << 5 | y0 << 4 | 10 | z0;
                break;
              case 4:
                declet = z2 << 9 | z1 << 8 | x0 << 7 | y2 << 6 | y1 << 5 | y0 << 4 | 12 | z0;
                break;
              case 6:
                declet = z2 << 9 | z1 << 8 | x0 << 7 | y0 << 4 | 14 | z0;
                break;
              case 5:
                declet = y2 << 9 | y1 << 8 | x0 << 7 | 32 | y0 << 4 | 14 | z0;
                break;
              case 3:
                declet = x2 << 9 | x1 << 8 | x0 << 7 | 64 | y0 << 4 | 14 | z0;
                break;
              default:
                declet = x0 << 7 | 96 | y0 << 4 | 14 | z0;
                break;
            }
            TRIPLE_TO_DPD[d0 * 100 + d1 * 10 + d2] = declet;
          }
        }
      }
      for (let p = 0; p < 1024; p++) {
        const p9 = p >> 9 & 1, p8 = p >> 8 & 1, p7 = p >> 7 & 1;
        const p6 = p >> 6 & 1, p5 = p >> 5 & 1, p4 = p >> 4 & 1;
        const p3 = p >> 3 & 1, p2 = p >> 2 & 1, p1 = p >> 1 & 1, p0 = p & 1;
        let d0, d1, d2;
        if (!p3) {
          d0 = p9 << 2 | p8 << 1 | p7;
          d1 = p6 << 2 | p5 << 1 | p4;
          d2 = p2 << 2 | p1 << 1 | p0;
        } else {
          const mode = p2 << 1 | p1;
          if (mode === 0) {
            d0 = p9 << 2 | p8 << 1 | p7;
            d1 = p6 << 2 | p5 << 1 | p4;
            d2 = 8 | p0;
          } else if (mode === 1) {
            d0 = p9 << 2 | p8 << 1 | p7;
            d1 = 8 | p4;
            d2 = p6 << 2 | p5 << 1 | p0;
          } else if (mode === 2) {
            d0 = 8 | p7;
            d1 = p6 << 2 | p5 << 1 | p4;
            d2 = p9 << 2 | p8 << 1 | p0;
          } else {
            const sub = p6 << 1 | p5;
            if (sub === 0) {
              d0 = 8 | p7;
              d1 = 8 | p4;
              d2 = p9 << 2 | p8 << 1 | p0;
            } else if (sub === 1) {
              d0 = 8 | p7;
              d1 = p9 << 2 | p8 << 1 | p4;
              d2 = 8 | p0;
            } else if (sub === 2) {
              d0 = p9 << 2 | p8 << 1 | p7;
              d1 = 8 | p4;
              d2 = 8 | p0;
            } else {
              d0 = 8 | p7;
              d1 = 8 | p4;
              d2 = 8 | p0;
            }
          }
        }
        DPD_TO_TRIPLE[p] = d0 * 100 + d1 * 10 + d2;
      }
    })();
    function parseDecimalInput(raw) {
      if (typeof raw === "number") {
        if (Number.isNaN(raw)) {
          return { kind: "special", highWord: DECIMAL64_NAN };
        }
        if (!Number.isFinite(raw)) {
          return { kind: "special", highWord: raw > 0 ? DECIMAL64_INFINITY : DECIMAL64_NEG_INFINITY };
        }
        if (Object.is(raw, -0)) {
          return { kind: "finite", sign: 1n, coefficient: 0n, exponent: 0 };
        }
        raw = raw.toString();
      } else if (typeof raw === "bigint") {
        return raw < 0n ? { kind: "finite", sign: 1n, coefficient: -raw, exponent: 0 } : { kind: "finite", sign: 0n, coefficient: raw, exponent: 0 };
      }
      const str = String(raw).trim();
      if (!str.length) {
        throw new Error("Invalid decimal value: empty string");
      }
      let sign = 0n;
      let body = str;
      if (body[0] === "-") {
        sign = 1n;
        body = body.slice(1);
      } else if (body[0] === "+") {
        body = body.slice(1);
      }
      const lower = body.toLowerCase();
      if (lower === "infinity" || lower === "inf") {
        return { kind: "special", highWord: sign ? DECIMAL64_NEG_INFINITY : DECIMAL64_INFINITY };
      }
      if (lower === "nan" || lower === "qnan") {
        return { kind: "special", highWord: sign ? DECIMAL64_NEG_NAN : DECIMAL64_NAN };
      }
      if (lower === "snan") {
        return { kind: "special", highWord: sign ? DECIMAL64_NEG_SNAN : DECIMAL64_SNAN };
      }
      const match = /^(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(body);
      if (!match) {
        throw new Error(`Invalid decimal value: "${str}"`);
      }
      const intDigits = match[1] || "";
      const fracDigits = match[2] !== void 0 ? match[2] : match[3] || "";
      const expStr = match[4];
      const digits = (intDigits + fracDigits).replace(/^0+/, "");
      const expOffset = expStr !== void 0 ? Number(expStr) : 0;
      if (!Number.isSafeInteger(expOffset)) {
        throw new Error(`Exponent out of range in "${str}"`);
      }
      if (digits.length === 0) {
        return { kind: "finite", sign, coefficient: 0n, exponent: 0 };
      }
      const coefficient = BigInt(digits);
      const exponent = expOffset - fracDigits.length;
      return { kind: "finite", sign, coefficient, exponent };
    }
    function encodeCombination(expTop, msd) {
      if (msd <= 7) {
        return expTop << 3n | BigInt(msd);
      }
      return 0x18n | expTop << 1n | BigInt(msd & 1);
    }
    function packDpdCoefficient(coefficient, totalDigits) {
      const padded = coefficient.toString().padStart(totalDigits, "0");
      const msd = padded.charCodeAt(0) - 48;
      let cont = 0n;
      for (let i = 1; i < totalDigits; i += 3) {
        const triple = (padded.charCodeAt(i) - 48) * 100 + (padded.charCodeAt(i + 1) - 48) * 10 + (padded.charCodeAt(i + 2) - 48);
        cont = cont << 10n | BigInt(TRIPLE_TO_DPD[triple]);
      }
      return { msd, cont };
    }
    function unpackDpdCoefficient(msd, cont, decletCount) {
      let digits = msd > 0 ? String(msd) : "";
      for (let i = decletCount - 1; i >= 0; i--) {
        const declet = Number(cont >> BigInt(i * 10) & 0x3ffn);
        const triple = DPD_TO_TRIPLE[declet];
        const d0 = Math.floor(triple / 100);
        const d1 = Math.floor(triple % 100 / 10);
        const d2 = triple % 10;
        if (digits.length > 0) {
          digits += String(d0) + String(d1) + String(d2);
        } else if (d0 > 0) {
          digits = String(d0) + String(d1) + String(d2);
        } else if (d1 > 0) {
          digits = String(d1) + String(d2);
        } else if (d2 > 0) {
          digits = String(d2);
        }
      }
      return digits || "0";
    }
    function formatDecodedDecimal(sign, coeffStr, unbias) {
      const signStr = sign ? "-" : "";
      if (coeffStr === "0") {
        return signStr + "0";
      }
      if (unbias === 0) {
        return signStr + coeffStr;
      }
      if (unbias > 0) {
        if (unbias <= PLAIN_EXPONENT_LIMIT) {
          return signStr + coeffStr + "0".repeat(unbias);
        }
        const sciExp2 = unbias + coeffStr.length - 1;
        const mantissa2 = coeffStr.length === 1 ? coeffStr : coeffStr[0] + "." + coeffStr.slice(1);
        return signStr + mantissa2 + "E+" + sciExp2;
      }
      const absExp = -unbias;
      if (absExp < coeffStr.length) {
        const split = coeffStr.length - absExp;
        return signStr + coeffStr.slice(0, split) + "." + coeffStr.slice(split);
      }
      if (absExp <= PLAIN_EXPONENT_LIMIT) {
        return signStr + "0." + "0".repeat(absExp - coeffStr.length) + coeffStr;
      }
      const sciExp = unbias + coeffStr.length - 1;
      const mantissa = coeffStr.length === 1 ? coeffStr : coeffStr[0] + "." + coeffStr.slice(1);
      return signStr + mantissa + "E" + (sciExp >= 0 ? "+" + sciExp : String(sciExp));
    }
    function encodeDecimal64(value) {
      if (value === null || value === void 0) {
        return Buffer.alloc(8);
      }
      if (Buffer.isBuffer(value)) {
        return value.slice(0, 8);
      }
      const parsed = parseDecimalInput(value);
      if (parsed.kind === "special") {
        return bigIntToBuffer(parsed.highWord, 8);
      }
      let { sign, coefficient, exponent } = parsed;
      if (typeof value === "number" && coefficient > DECIMAL64_MAX_COEFFICIENT) {
        const rounded = parseDecimalInput(Math.abs(value).toPrecision(DECIMAL64_DIGITS));
        if (rounded.kind === "finite") {
          coefficient = rounded.coefficient;
          exponent = rounded.exponent;
        }
      }
      if (coefficient === 0n) {
        const expBig2 = BigInt(DECIMAL64_BIAS);
        const combo2 = encodeCombination(expBig2 >> 8n & 0x3n, 0);
        const encoded2 = sign << 63n | combo2 << 58n | (expBig2 & 0xffn) << 50n;
        return bigIntToBuffer(encoded2, 8);
      }
      while (coefficient % 10n === 0n && exponent < DECIMAL64_MAX_EXPONENT) {
        coefficient /= 10n;
        exponent++;
      }
      while (exponent > DECIMAL64_MAX_EXPONENT && coefficient * 10n <= DECIMAL64_MAX_COEFFICIENT) {
        coefficient *= 10n;
        exponent--;
      }
      if (coefficient > DECIMAL64_MAX_COEFFICIENT) {
        throw new Error(`Coefficient ${coefficient} exceeds Decimal64 maximum`);
      }
      const biasedExponent = exponent + DECIMAL64_BIAS;
      if (biasedExponent < 0 || biasedExponent > DECIMAL64_MAX_BIASED_EXPONENT) {
        throw new Error(`Exponent ${exponent} out of Decimal64 range`);
      }
      const { msd, cont } = packDpdCoefficient(coefficient, DECIMAL64_DIGITS);
      const expBig = BigInt(biasedExponent);
      const combo = encodeCombination(expBig >> 8n & 0x3n, msd);
      const encoded = sign << 63n | combo << 58n | (expBig & 0xffn) << 50n | cont & 0x3ffffffffffffn;
      return bigIntToBuffer(encoded, 8);
    }
    function decodeDecimal64(buffer) {
      if (buffer.length !== 8) {
        throw new Error("Decimal64 buffer must be 8 bytes");
      }
      const encoded = bufferToBigInt(buffer);
      const sign = encoded >> 63n & 0x1n;
      const combo = encoded >> 58n & 0x1fn;
      if ((combo & 0x1en) === 0x1en) {
        if ((combo & 0x1n) === 0n) {
          return sign ? -Infinity : Infinity;
        }
        return NaN;
      }
      let msd;
      let expTop;
      if ((combo & 0x18n) !== 0x18n) {
        expTop = combo >> 3n & 0x3n;
        msd = Number(combo & 0x7n);
      } else {
        expTop = combo >> 1n & 0x3n;
        msd = 8 + Number(combo & 0x1n);
      }
      const expLow = encoded >> 50n & 0xffn;
      const biasedExponent = Number(expTop << 8n | expLow);
      const coeffCont = encoded & 0x3ffffffffffffn;
      const coeffStr = unpackDpdCoefficient(msd, coeffCont, 5);
      return formatDecodedDecimal(sign, coeffStr, biasedExponent - DECIMAL64_BIAS);
    }
    function encodeDecimal128(value) {
      if (value === null || value === void 0) {
        return Buffer.alloc(16);
      }
      if (Buffer.isBuffer(value)) {
        return value.slice(0, 16);
      }
      const parsed = parseDecimalInput(value);
      if (parsed.kind === "special") {
        const buf2 = Buffer.alloc(16);
        bufferWriteBigInt(buf2, parsed.highWord, 0, 8);
        return buf2;
      }
      let { sign, coefficient, exponent } = parsed;
      if (coefficient === 0n) {
        const expBig2 = BigInt(DECIMAL128_BIAS);
        const combo2 = encodeCombination(expBig2 >> 12n & 0x3n, 0);
        const high2 = sign << 63n | combo2 << 58n | (expBig2 & 0xfffn) << 46n;
        const buf2 = Buffer.alloc(16);
        bufferWriteBigInt(buf2, high2, 0, 8);
        return buf2;
      }
      while (coefficient % 10n === 0n && exponent < DECIMAL128_MAX_EXPONENT) {
        coefficient /= 10n;
        exponent++;
      }
      while (exponent > DECIMAL128_MAX_EXPONENT && coefficient * 10n <= DECIMAL128_MAX_COEFFICIENT) {
        coefficient *= 10n;
        exponent--;
      }
      if (coefficient > DECIMAL128_MAX_COEFFICIENT) {
        throw new Error(`Coefficient ${coefficient} exceeds Decimal128 maximum`);
      }
      const biasedExponent = exponent + DECIMAL128_BIAS;
      if (biasedExponent < 0 || biasedExponent > DECIMAL128_MAX_BIASED_EXPONENT) {
        throw new Error(`Exponent ${exponent} out of Decimal128 range`);
      }
      const { msd, cont } = packDpdCoefficient(coefficient, DECIMAL128_DIGITS);
      const expBig = BigInt(biasedExponent);
      const combo = encodeCombination(expBig >> 12n & 0x3n, msd);
      const high = sign << 63n | combo << 58n | (expBig & 0xfffn) << 46n | cont >> 64n & 0x3fffffffffffn;
      const low = cont & 0xffffffffffffffffn;
      const buf = Buffer.alloc(16);
      bufferWriteBigInt(buf, high, 0, 8);
      bufferWriteBigInt(buf, low, 8, 8);
      return buf;
    }
    function decodeDecimal128(buffer) {
      if (buffer.length !== 16) {
        throw new Error("Decimal128 buffer must be 16 bytes");
      }
      const high = bufferToBigInt(buffer.subarray(0, 8));
      const low = bufferToBigInt(buffer.subarray(8, 16));
      const sign = high >> 63n & 0x1n;
      const combo = high >> 58n & 0x1fn;
      if ((combo & 0x1en) === 0x1en) {
        if ((combo & 0x1n) === 0n) {
          return sign ? -Infinity : Infinity;
        }
        return NaN;
      }
      let msd;
      let expTop;
      if ((combo & 0x18n) !== 0x18n) {
        expTop = combo >> 3n & 0x3n;
        msd = Number(combo & 0x7n);
      } else {
        expTop = combo >> 1n & 0x3n;
        msd = 8 + Number(combo & 0x1n);
      }
      const expLow = high >> 46n & 0xfffn;
      const biasedExponent = Number(expTop << 12n | expLow);
      const coeffCont = (high & 0x3fffffffffffn) << 64n | low;
      const coeffStr = unpackDpdCoefficient(msd, coeffCont, 11);
      return formatDecodedDecimal(sign, coeffStr, biasedExponent - DECIMAL128_BIAS);
    }
    function bigIntToBuffer(value, size) {
      const buf = Buffer.alloc(size);
      let val = value;
      for (let i = size - 1; i >= 0; i--) {
        buf[i] = Number(val & 0xffn);
        val >>= 8n;
      }
      return buf;
    }
    function bufferToBigInt(buffer) {
      let result = 0n;
      for (let i = 0; i < buffer.length; i++) {
        result = result << 8n | BigInt(buffer[i]);
      }
      return result;
    }
    function bufferWriteBigInt(buffer, value, offset, size) {
      let val = value;
      for (let i = offset + size - 1; i >= offset; i--) {
        buffer[i] = Number(val & 0xffn);
        val >>= 8n;
      }
    }
  }
});

// node_modules/node-firebird/lib/wire/serialize.js
var require_serialize = __commonJS({
  "node_modules/node-firebird/lib/wire/serialize.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.BitSet = exports2.XdrReader = exports2.XdrWriter = exports2.BlrReader = exports2.BlrWriter = void 0;
    var ieee754_decimal_1 = require_ieee754_decimal();
    function align(n) {
      return n + 3 & ~3;
    }
    var MAX_STRING_SIZE = 255;
    var BlrWriter = class {
      constructor(size) {
        this.buffer = Buffer.alloc(size || 32);
        this.pos = 0;
      }
      ensure(len) {
        var newlen = this.buffer.length;
        while (newlen < this.pos + len)
          newlen *= 2;
        if (this.buffer.length >= newlen)
          return;
        var b = Buffer.alloc(newlen);
        this.buffer.copy(b);
        this.buffer = b;
      }
      addByte(b) {
        this.ensure(1);
        this.buffer.writeUInt8(b, this.pos);
        this.pos++;
      }
      addShort(b) {
        this.ensure(1);
        this.buffer.writeInt8(b, this.pos);
        this.pos++;
      }
      addSmall(b) {
        this.ensure(2);
        this.buffer.writeInt16LE(b, this.pos);
        this.pos += 2;
      }
      addWord(b) {
        this.ensure(2);
        this.buffer.writeUInt16LE(b, this.pos);
        this.pos += 2;
      }
      addInt32(b) {
        this.ensure(4);
        this.buffer.writeUInt32LE(b, this.pos);
        this.pos += 4;
      }
      addByteInt32(c, b) {
        this.addByte(c);
        this.ensure(4);
        this.buffer.writeUInt32LE(b, this.pos);
        this.pos += 4;
      }
      addNumeric(c, v) {
        if (v < 256) {
          this.ensure(3);
          this.buffer.writeUInt8(c, this.pos);
          this.pos++;
          this.buffer.writeUInt8(1, this.pos);
          this.pos++;
          this.buffer.writeUInt8(v, this.pos);
          this.pos++;
          return;
        }
        this.ensure(6);
        this.buffer.writeUInt8(c, this.pos);
        this.pos++;
        this.buffer.writeUInt8(4, this.pos);
        this.pos++;
        this.buffer.writeInt32BE(v, this.pos);
        this.pos += 4;
      }
      addBytes(b) {
        this.ensure(b.length);
        for (var i = 0, length = b.length; i < length; i++) {
          this.buffer.writeUInt8(b[i], this.pos);
          this.pos++;
        }
      }
      addString(c, s, encoding) {
        this.addByte(c);
        var len = Buffer.byteLength(s, encoding);
        if (len > MAX_STRING_SIZE)
          throw new Error("blr string is too big");
        this.ensure(len + 1);
        this.buffer.writeUInt8(len, this.pos);
        this.pos++;
        this.buffer.write(s, this.pos, len, encoding);
        this.pos += len;
      }
      addBuffer(b) {
        this.addWord(b.length);
        this.ensure(b.length);
        b.copy(this.buffer, this.pos);
        this.pos += b.length;
      }
      addString2(c, s, encoding) {
        this.addByte(c);
        var len = Buffer.byteLength(s, encoding);
        if (len > MAX_STRING_SIZE * MAX_STRING_SIZE)
          throw new Error("blr string is too big");
        this.ensure(len + 2);
        this.buffer.writeUInt16LE(len, this.pos);
        this.pos += 2;
        this.buffer.write(s, this.pos, len, encoding);
        this.pos += len;
      }
      addMultiblockPart(c, s, encoding) {
        var buff = Buffer.from(s, encoding);
        var remaining = buff.length;
        var step = 0;
        while (remaining > 0) {
          var toWrite = Math.min(remaining, 254);
          this.addByte(c);
          this.addByte(toWrite + 1);
          this.addByte(step);
          this.ensure(toWrite);
          buff.copy(this.buffer, this.pos, step * 254, step * 254 + toWrite);
          step++;
          remaining -= toWrite;
          this.pos += toWrite;
        }
      }
    };
    exports2.BlrWriter = BlrWriter;
    var BlrReader = class {
      constructor(buffer) {
        this.buffer = buffer;
        this.pos = 0;
      }
      readByteCode() {
        return this.buffer.readUInt8(this.pos++);
      }
      readInt32() {
        var value = this.buffer.readUInt32LE(this.pos);
        this.pos += 4;
        return value;
      }
      readInt() {
        var len = this.buffer.readUInt16LE(this.pos);
        this.pos += 2;
        var value;
        switch (len) {
          case 1:
            value = this.buffer.readInt8(this.pos);
            break;
          case 2:
            value = this.buffer.readInt16LE(this.pos);
            break;
          case 4:
            value = this.buffer.readInt32LE(this.pos);
            break;
          case 8:
            value = Number(this.buffer.readBigInt64LE(this.pos));
        }
        this.pos += len;
        return value;
      }
      readString(encoding) {
        var len = this.buffer.readUInt16LE(this.pos);
        var str;
        this.pos += 2;
        if (len <= 0)
          return "";
        str = this.buffer.toString(encoding, this.pos, this.pos + len);
        this.pos += len;
        return str;
      }
      readSegment() {
        var ret, tmp;
        var len = this.buffer.readUInt16LE(this.pos);
        this.pos += 2;
        while (len > 0) {
          if (ret) {
            tmp = ret;
            ret = Buffer.alloc(tmp.length + len);
            tmp.copy(ret);
            this.buffer.copy(ret, tmp.length, this.pos, this.pos + len);
          } else {
            ret = Buffer.alloc(len);
            this.buffer.copy(ret, 0, this.pos, this.pos + len);
          }
          this.pos += len;
          if (this.pos === this.buffer.length)
            break;
          len = this.buffer.readUInt16LE(this.pos);
          this.pos += 2;
        }
        return ret ? ret : Buffer.alloc(0);
      }
    };
    exports2.BlrReader = BlrReader;
    var XdrWriter = class {
      constructor(size) {
        this.buffer = Buffer.alloc(size || 32);
        this.pos = 0;
      }
      ensure(len) {
        var newlen = this.buffer.length;
        while (newlen < this.pos + len)
          newlen *= 2;
        if (this.buffer.length >= newlen)
          return;
        var b = Buffer.alloc(newlen);
        this.buffer.copy(b);
        this.buffer = b;
      }
      addInt(value) {
        this.ensure(4);
        this.buffer.writeInt32BE(value, this.pos);
        this.pos += 4;
      }
      addInt64(value) {
        this.ensure(8);
        this.buffer.writeBigInt64BE(typeof value === "bigint" ? value : BigInt(Math.trunc(value)), this.pos);
        this.pos += 8;
      }
      addInt128(value) {
        this.ensure(16);
        const bigValue = BigInt(value);
        const high = bigValue >> BigInt(64);
        const low = bigValue & BigInt("0xFFFFFFFFFFFFFFFF");
        this.buffer.writeBigInt64BE(high, this.pos);
        this.pos += 8;
        this.buffer.writeBigUInt64BE(low, this.pos);
        this.pos += 8;
      }
      addDecFloat16(value) {
        this.ensure(8);
        const encoded = (0, ieee754_decimal_1.encodeDecimal64)(value);
        encoded.copy(this.buffer, this.pos, 0, 8);
        this.pos += 8;
      }
      addDecFloat34(value) {
        this.ensure(16);
        const encoded = (0, ieee754_decimal_1.encodeDecimal128)(value);
        encoded.copy(this.buffer, this.pos, 0, 16);
        this.pos += 16;
      }
      addUInt(value) {
        this.ensure(4);
        this.buffer.writeUInt32BE(value, this.pos);
        this.pos += 4;
      }
      addString(s, encoding) {
        var len = Buffer.byteLength(s, encoding);
        var alen = align(len);
        this.ensure(alen + 4);
        this.buffer.writeInt32BE(len, this.pos);
        this.pos += 4;
        this.buffer.write(s, this.pos, len, encoding);
        this.buffer.fill(0, this.pos + len, this.pos + alen);
        this.pos += alen;
      }
      /** addString for pre-encoded bytes (codepage connection charsets). */
      addStringBuffer(b) {
        var alen = align(b.length);
        this.ensure(alen + 4);
        this.buffer.writeInt32BE(b.length, this.pos);
        this.pos += 4;
        b.copy(this.buffer, this.pos);
        this.buffer.fill(0, this.pos + b.length, this.pos + alen);
        this.pos += alen;
      }
      addText(s, encoding) {
        var len = Buffer.byteLength(s, encoding);
        var alen = align(len);
        this.ensure(alen);
        this.buffer.write(s, this.pos, len, encoding);
        this.buffer.fill(0, this.pos + len, this.pos + alen);
        this.pos += alen;
      }
      addParamBuffer(b) {
        var len = b.length;
        var alen = align(len);
        this.ensure(alen);
        b.copy(this.buffer, this.pos);
        this.buffer.fill(0, this.pos + len, this.pos + alen);
        this.pos += alen;
      }
      addBlr(blr) {
        var alen = align(blr.pos);
        this.ensure(alen + 4);
        this.buffer.writeInt32BE(blr.pos, this.pos);
        this.pos += 4;
        blr.buffer.copy(this.buffer, this.pos, 0, blr.pos);
        this.buffer.fill(0, this.pos + blr.pos, this.pos + alen);
        this.pos += alen;
      }
      getData() {
        return this.buffer.slice(0, this.pos);
      }
      addDouble(value) {
        this.ensure(8);
        this.buffer.writeDoubleBE(value, this.pos);
        this.pos += 8;
      }
      addFloat(value) {
        this.ensure(4);
        this.buffer.writeFloatBE(value, this.pos);
        this.pos += 4;
      }
      addQuad(quad) {
        this.ensure(8);
        var b = this.buffer;
        b.writeInt32BE(quad.high, this.pos);
        this.pos += 4;
        b.writeInt32BE(quad.low, this.pos);
        this.pos += 4;
      }
      addBuffer(buffer) {
        this.ensure(buffer.length);
        buffer.copy(this.buffer, this.pos, 0, buffer.length);
        this.pos += buffer.length;
      }
      addAlignment(len) {
        var alen = 4 - len & 3;
        this.ensure(alen);
        this.buffer.write("ffffff", this.pos, alen, "hex");
        this.pos += alen;
      }
    };
    exports2.XdrWriter = XdrWriter;
    var XdrReader = class {
      constructor(buffer) {
        this.buffer = buffer;
        this.pos = 0;
      }
      readInt() {
        var r = this.buffer.readInt32BE(this.pos);
        this.pos += 4;
        return r;
      }
      readUInt() {
        var r = this.buffer.readUInt32BE(this.pos);
        this.pos += 4;
        return r;
      }
      readInt64() {
        return Number(this.readInt64BigInt());
      }
      readInt64BigInt() {
        const result = this.buffer.readBigInt64BE(this.pos);
        this.pos += 8;
        return result;
      }
      readInt128() {
        var high = this.buffer.readBigUInt64BE(this.pos);
        this.pos += 8;
        var low = this.buffer.readBigUInt64BE(this.pos);
        this.pos += 8;
        return (BigInt(high) << BigInt(64)) + BigInt(low);
      }
      readInt128Signed() {
        var high = this.buffer.readBigInt64BE(this.pos);
        this.pos += 8;
        var low = this.buffer.readBigUInt64BE(this.pos);
        this.pos += 8;
        return (BigInt(high) << BigInt(64)) + BigInt(low);
      }
      readDecFloat16() {
        const buf = this.buffer.slice(this.pos, this.pos + 8);
        this.pos += 8;
        return (0, ieee754_decimal_1.decodeDecimal64)(buf);
      }
      readDecFloat34() {
        const buf = this.buffer.slice(this.pos, this.pos + 16);
        this.pos += 16;
        return (0, ieee754_decimal_1.decodeDecimal128)(buf);
      }
      readShort() {
        var r = this.buffer.readInt16BE(this.pos);
        this.pos += 2;
        return r;
      }
      readQuad() {
        var b = this.buffer;
        var high = b.readInt32BE(this.pos);
        this.pos += 4;
        var low = b.readInt32BE(this.pos);
        this.pos += 4;
        return { low, high };
      }
      readFloat() {
        var r = this.buffer.readFloatBE(this.pos);
        this.pos += 4;
        return r;
      }
      readDouble() {
        var r = this.buffer.readDoubleBE(this.pos);
        this.pos += 8;
        return r;
      }
      readArray() {
        var len = this.readInt();
        if (!len)
          return;
        if (len < 0)
          len &= 65535;
        var r = this.buffer.slice(this.pos, this.pos + len);
        this.pos += align(len);
        return r;
      }
      readBuffer(len, toAlign = true) {
        if (!arguments.length) {
          len = this.readInt();
        }
        if (len !== null && len !== void 0) {
          if (len <= 0) {
            return Buffer.alloc(0);
          }
          var r = this.buffer.slice(this.pos, this.pos + len);
          this.pos += toAlign ? align(len) : len;
          return r;
        }
      }
      readString(encoding) {
        var len = this.readInt();
        return this.readText(len, encoding);
      }
      readText(len, encoding) {
        if (len <= 0)
          return "";
        var r = this.buffer.toString(encoding, this.pos, this.pos + len);
        this.pos += align(len);
        return r;
      }
    };
    exports2.XdrReader = XdrReader;
    var WORD_LOG = 5;
    var BUFFER_BITS = 8;
    var BIT_ON = 1;
    var BIT_OFF = 0;
    var BitSet = class {
      constructor(buffer) {
        this.data = [];
        if (buffer) {
          this.scale(buffer.length * BUFFER_BITS);
          for (var i = 0; i < buffer.length; i++) {
            var n = buffer[i];
            for (var j = 0; j < BUFFER_BITS; j++) {
              var k = i * BUFFER_BITS + j;
              this.data[k >>> WORD_LOG] |= (n >> j & BIT_ON) << k;
            }
          }
        }
      }
      scale(index) {
        var l = index >>> WORD_LOG;
        for (var i = this.data.length; l >= i; l--) {
          this.data.push(BIT_OFF);
        }
      }
      set(index, value) {
        let pos = index >>> 3;
        for (let i = this.data.length; pos >= i; pos--) {
          this.data.push(BIT_OFF);
        }
        pos = index >>> 3;
        if (value === void 0 || value) {
          this.data[pos] |= 1 << index % BUFFER_BITS;
        } else {
          this.data[pos] &= ~(1 << index % BUFFER_BITS);
        }
      }
      get(index) {
        var n = index >>> WORD_LOG;
        if (n >= this.data.length) {
          return BIT_OFF;
        }
        return this.data[n] >>> index & BIT_ON;
      }
      toBuffer() {
        return Buffer.from(this.data);
      }
    };
    exports2.BitSet = BitSet;
  }
});

// node_modules/node-firebird/lib/srp.js
var require_srp = __commonJS({
  "node_modules/node-firebird/lib/srp.js"(exports2) {
    "use strict";
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.PRIME_N = void 0;
    exports2.clientSeed = clientSeed;
    exports2.serverSeed = serverSeed;
    exports2.serverSession = serverSession;
    exports2.clientProof = clientProof;
    exports2.hexPad = hexPad;
    var crypto_1 = __importDefault(require("crypto"));
    var SRP_KEY_SIZE = 128;
    var SRP_KEY_MAX = BigInt("340282366920938463463374607431768211456");
    var DEBUG = false;
    var DEBUG_PRIVATE_KEY = BigInt("0x84316857F47914F838918D5C12CE3A3E7A9B2D7C9486346809E9EEFCE8DE7CD4259D8BE4FD0BCC2D259553769E078FA61EE2977025E4DA42F7FD97914D8A33723DFAFBC00770B7DA0C2E3778A05790F0C0F33C32A19ED88A12928567749021B3FD45DCD1CE259C45325067E3DDC972F87867349BA82C303CCCAA9B207218007B");
    var PRIME = {
      N: BigInt("0xE67D2E994B2F900C3F41F08F5BB2627ED0D49EE1FE767A52EFCD565CD6E768812C3E1E9CE8F0A8BEA6CB13CD29DDEBF7A96D4A93B55D488DF099A15C89DCB0640738EB2CBDD9A8F7BAB561AB1B0DC1C6CDABF303264A08D1BCA932D1F1EE428B619D970F342ABA9A65793B8B2F041AE5364350C16F735F56ECBCA87BD57B29E7"),
      g: BigInt(2),
      k: BigInt("1277432915985975349439481660349303019122249719989")
    };
    var kCache = {};
    function getK(hashAlgo) {
      if (!kCache[hashAlgo]) {
        kCache[hashAlgo] = BigInt("0x" + getHash(hashAlgo, pad(PRIME.N), pad(PRIME.g)));
      }
      return kCache[hashAlgo];
    }
    function clientSeed(a = toBigInt(crypto_1.default.randomBytes(SRP_KEY_SIZE)) % PRIME.N) {
      var A = modPow(PRIME.g, a, PRIME.N);
      dump("a", a);
      dump("A", A);
      return {
        public: A,
        private: a
      };
    }
    function serverSeed(user, password, salt, b, hashAlgo = "sha1") {
      if (typeof b === "string") {
        hashAlgo = b;
        b = void 0;
      }
      const bKey = b === void 0 || b === null ? toBigInt(crypto_1.default.randomBytes(SRP_KEY_SIZE)) : b;
      var v = getVerifier(user, password, salt, "sha1");
      var gb = modPow(PRIME.g, bKey, PRIME.N);
      var k = getK("sha1");
      var kv = k * v % PRIME.N;
      var B = (kv + gb) % PRIME.N;
      dump("v", v);
      dump("b", bKey);
      dump("gb", bKey);
      dump("kv", v);
      dump("B", B);
      return {
        public: B,
        private: bKey
      };
    }
    function serverSession(user, password, salt, A, B, b, hashAlgo = "sha1") {
      var u = getScramble(A, B, "sha1");
      var v = getVerifier(user, password, salt, "sha1");
      var vu = modPow(v, u, PRIME.N);
      var Avu = A * vu % PRIME.N;
      var sessionSecret = modPow(Avu, b, PRIME.N);
      var K = getHash("sha1", toBuffer(sessionSecret));
      dump("server sessionSecret", sessionSecret);
      dump("server K", K);
      return BigInt("0x" + K);
    }
    function clientProof(user, password, salt, A, B, a, hashAlgo = "sha1") {
      var K = clientSession(user, password, salt, A, B, a, "sha1");
      var n1, n2;
      n1 = toBigInt(getHash("sha1", toBuffer(PRIME.N)));
      n2 = toBigInt(getHash("sha1", toBuffer(PRIME.g)));
      dump("n1", n1);
      dump("n2", n2);
      n1 = modPow(n1, n2, PRIME.N);
      n2 = toBigInt(getHash("sha1", user));
      var M = toBigInt(getHash(hashAlgo, toBuffer(n1), toBuffer(n2), salt, toBuffer(A), toBuffer(B), K));
      dump("n1-2", n1);
      dump("n2-2", n2);
      dump("proof:M", M);
      return {
        clientSessionKey: toBigInt(K),
        authData: M
      };
    }
    function hexPad(hex) {
      if (hex.length % 2 !== 0) {
        hex = "0" + hex;
      }
      return hex;
    }
    exports2.PRIME_N = PRIME.N;
    function pad(n) {
      var buff = Buffer.from(hexPad(n.toString(16)), "hex");
      if (buff.length > SRP_KEY_SIZE) {
        buff = buff.slice(buff.length - SRP_KEY_SIZE, buff.length);
      } else if (buff.length < SRP_KEY_SIZE) {
        var padded = Buffer.alloc(SRP_KEY_SIZE);
        buff.copy(padded, SRP_KEY_SIZE - buff.length);
        buff = padded;
      }
      return buff;
    }
    function getScramble(A, B, hashAlgo = "sha1") {
      return BigInt("0x" + getHash(hashAlgo, toBuffer(A), toBuffer(B)));
    }
    function clientSession(user, password, salt, A, B, a, hashAlgo = "sha1") {
      var u = getScramble(A, B, "sha1");
      var x = getUserHash(user, salt, password, "sha1");
      var gx = modPow(PRIME.g, x, PRIME.N);
      var k = getK("sha1");
      var kgx = k * gx % PRIME.N;
      var diff = (B - kgx) % PRIME.N;
      if (diff < 0n) {
        diff = diff + PRIME.N;
      }
      var ux = u * x % PRIME.N;
      var aux = (a + ux) % PRIME.N;
      var sessionSecret = modPow(diff, aux, PRIME.N);
      var K = Buffer.from(getHash("sha1", toBuffer(sessionSecret)), "hex");
      dump("B", B);
      dump("u", u);
      dump("x", x);
      dump("gx", gx);
      dump("kgx", kgx);
      dump("diff", diff);
      dump("ux", ux);
      dump("aux", aux);
      dump("sessionSecret", sessionSecret);
      dump("sessionKey(K)", K);
      return K;
    }
    function getUserHash(user, salt, password, hashAlgo = "sha1") {
      var hash1 = getHash(hashAlgo, user.toUpperCase(), ":", password);
      var hash2 = getHash(hashAlgo, salt, toBuffer(hash1));
      return toBigInt(hash2);
    }
    function getVerifier(user, password, salt, hashAlgo = "sha1") {
      return modPow(PRIME.g, getUserHash(user, salt, password, hashAlgo), PRIME.N);
    }
    function getHash(algo, ...data) {
      var hash = crypto_1.default.createHash(algo);
      for (var d of data) {
        hash.update(d);
      }
      return hash.digest("hex");
    }
    function toBuffer(bigInt) {
      return Buffer.from(typeof bigInt === "bigint" ? hexPad(bigInt.toString(16)) : bigInt, "hex");
    }
    function toBigInt(hex) {
      return BigInt("0x" + (Buffer.isBuffer(hex) ? hex.toString("hex") : hex));
    }
    function dump(key, value) {
      if (DEBUG) {
        if (typeof value === "bigint") {
          value = value.toString(16);
        }
        console.log(key + "=" + value);
      }
    }
    function modPow(base, exp, mod) {
      let result = 1n;
      base = base % mod;
      while (exp > 0n) {
        if (exp & 1n) {
          result = result * base % mod;
        }
        base = base * base % mod;
        exp >>= 1n;
      }
      return result;
    }
  }
});

// node_modules/node-firebird/lib/unix-crypt.js
var require_unix_crypt = __commonJS({
  "node_modules/node-firebird/lib/unix-crypt.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.crypt = crypt;
    var CON_SALT = [
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8,
      9,
      10,
      11,
      5,
      6,
      7,
      8,
      9,
      10,
      11,
      12,
      13,
      14,
      15,
      16,
      17,
      18,
      19,
      20,
      21,
      22,
      23,
      24,
      25,
      26,
      27,
      28,
      29,
      30,
      31,
      32,
      33,
      34,
      35,
      36,
      37,
      32,
      33,
      34,
      35,
      36,
      37,
      38,
      39,
      40,
      41,
      42,
      43,
      44,
      45,
      46,
      47,
      48,
      49,
      50,
      51,
      52,
      53,
      54,
      55,
      56,
      57,
      58,
      59,
      60,
      61,
      62,
      63,
      0,
      0,
      0,
      0,
      0
    ];
    var COV2CHAR = [
      46,
      47,
      48,
      49,
      50,
      51,
      52,
      53,
      54,
      55,
      56,
      57,
      65,
      66,
      67,
      68,
      69,
      70,
      71,
      72,
      73,
      74,
      75,
      76,
      77,
      78,
      79,
      80,
      81,
      82,
      83,
      84,
      85,
      86,
      87,
      88,
      89,
      90,
      97,
      98,
      99,
      100,
      101,
      102,
      103,
      104,
      105,
      106,
      107,
      108,
      109,
      110,
      111,
      112,
      113,
      114,
      115,
      116,
      117,
      118,
      119,
      120,
      121,
      122
    ];
    var SHIFT2 = [false, false, true, true, true, true, true, true, false, true, true, true, true, true, true, false];
    var SKB = [
      [
        0,
        16,
        536870912,
        536870928,
        65536,
        65552,
        536936448,
        536936464,
        2048,
        2064,
        536872960,
        536872976,
        67584,
        67600,
        536938496,
        536938512,
        32,
        48,
        536870944,
        536870960,
        65568,
        65584,
        536936480,
        536936496,
        2080,
        2096,
        536872992,
        536873008,
        67616,
        67632,
        536938528,
        536938544,
        524288,
        524304,
        537395200,
        537395216,
        589824,
        589840,
        537460736,
        537460752,
        526336,
        526352,
        537397248,
        537397264,
        591872,
        591888,
        537462784,
        537462800,
        524320,
        524336,
        537395232,
        537395248,
        589856,
        589872,
        537460768,
        537460784,
        526368,
        526384,
        537397280,
        537397296,
        591904,
        591920,
        537462816,
        537462832
      ],
      [
        0,
        33554432,
        8192,
        33562624,
        2097152,
        35651584,
        2105344,
        35659776,
        4,
        33554436,
        8196,
        33562628,
        2097156,
        35651588,
        2105348,
        35659780,
        1024,
        33555456,
        9216,
        33563648,
        2098176,
        35652608,
        2106368,
        35660800,
        1028,
        33555460,
        9220,
        33563652,
        2098180,
        35652612,
        2106372,
        35660804,
        268435456,
        301989888,
        268443648,
        301998080,
        270532608,
        304087040,
        270540800,
        304095232,
        268435460,
        301989892,
        268443652,
        301998084,
        270532612,
        304087044,
        270540804,
        304095236,
        268436480,
        301990912,
        268444672,
        301999104,
        270533632,
        304088064,
        270541824,
        304096256,
        268436484,
        301990916,
        268444676,
        301999108,
        270533636,
        304088068,
        270541828,
        304096260
      ],
      [
        0,
        1,
        262144,
        262145,
        16777216,
        16777217,
        17039360,
        17039361,
        2,
        3,
        262146,
        262147,
        16777218,
        16777219,
        17039362,
        17039363,
        512,
        513,
        262656,
        262657,
        16777728,
        16777729,
        17039872,
        17039873,
        514,
        515,
        262658,
        262659,
        16777730,
        16777731,
        17039874,
        17039875,
        134217728,
        134217729,
        134479872,
        134479873,
        150994944,
        150994945,
        151257088,
        151257089,
        134217730,
        134217731,
        134479874,
        134479875,
        150994946,
        150994947,
        151257090,
        151257091,
        134218240,
        134218241,
        134480384,
        134480385,
        150995456,
        150995457,
        151257600,
        151257601,
        134218242,
        134218243,
        134480386,
        134480387,
        150995458,
        150995459,
        151257602,
        151257603
      ],
      [
        0,
        1048576,
        256,
        1048832,
        8,
        1048584,
        264,
        1048840,
        4096,
        1052672,
        4352,
        1052928,
        4104,
        1052680,
        4360,
        1052936,
        67108864,
        68157440,
        67109120,
        68157696,
        67108872,
        68157448,
        67109128,
        68157704,
        67112960,
        68161536,
        67113216,
        68161792,
        67112968,
        68161544,
        67113224,
        68161800,
        131072,
        1179648,
        131328,
        1179904,
        131080,
        1179656,
        131336,
        1179912,
        135168,
        1183744,
        135424,
        1184e3,
        135176,
        1183752,
        135432,
        1184008,
        67239936,
        68288512,
        67240192,
        68288768,
        67239944,
        68288520,
        67240200,
        68288776,
        67244032,
        68292608,
        67244288,
        68292864,
        67244040,
        68292616,
        67244296,
        68292872
      ],
      [
        0,
        268435456,
        65536,
        268500992,
        4,
        268435460,
        65540,
        268500996,
        536870912,
        805306368,
        536936448,
        805371904,
        536870916,
        805306372,
        536936452,
        805371908,
        1048576,
        269484032,
        1114112,
        269549568,
        1048580,
        269484036,
        1114116,
        269549572,
        537919488,
        806354944,
        537985024,
        806420480,
        537919492,
        806354948,
        537985028,
        806420484,
        4096,
        268439552,
        69632,
        268505088,
        4100,
        268439556,
        69636,
        268505092,
        536875008,
        805310464,
        536940544,
        805376e3,
        536875012,
        805310468,
        536940548,
        805376004,
        1052672,
        269488128,
        1118208,
        269553664,
        1052676,
        269488132,
        1118212,
        269553668,
        537923584,
        806359040,
        537989120,
        806424576,
        537923588,
        806359044,
        537989124,
        806424580
      ],
      [
        0,
        134217728,
        8,
        134217736,
        1024,
        134218752,
        1032,
        134218760,
        131072,
        134348800,
        131080,
        134348808,
        132096,
        134349824,
        132104,
        134349832,
        1,
        134217729,
        9,
        134217737,
        1025,
        134218753,
        1033,
        134218761,
        131073,
        134348801,
        131081,
        134348809,
        132097,
        134349825,
        132105,
        134349833,
        33554432,
        167772160,
        33554440,
        167772168,
        33555456,
        167773184,
        33555464,
        167773192,
        33685504,
        167903232,
        33685512,
        167903240,
        33686528,
        167904256,
        33686536,
        167904264,
        33554433,
        167772161,
        33554441,
        167772169,
        33555457,
        167773185,
        33555465,
        167773193,
        33685505,
        167903233,
        33685513,
        167903241,
        33686529,
        167904257,
        33686537,
        167904265
      ],
      [
        0,
        256,
        524288,
        524544,
        16777216,
        16777472,
        17301504,
        17301760,
        16,
        272,
        524304,
        524560,
        16777232,
        16777488,
        17301520,
        17301776,
        2097152,
        2097408,
        2621440,
        2621696,
        18874368,
        18874624,
        19398656,
        19398912,
        2097168,
        2097424,
        2621456,
        2621712,
        18874384,
        18874640,
        19398672,
        19398928,
        512,
        768,
        524800,
        525056,
        16777728,
        16777984,
        17302016,
        17302272,
        528,
        784,
        524816,
        525072,
        16777744,
        16778e3,
        17302032,
        17302288,
        2097664,
        2097920,
        2621952,
        2622208,
        18874880,
        18875136,
        19399168,
        19399424,
        2097680,
        2097936,
        2621968,
        2622224,
        18874896,
        18875152,
        19399184,
        19399440
      ],
      [
        0,
        67108864,
        262144,
        67371008,
        2,
        67108866,
        262146,
        67371010,
        8192,
        67117056,
        270336,
        67379200,
        8194,
        67117058,
        270338,
        67379202,
        32,
        67108896,
        262176,
        67371040,
        34,
        67108898,
        262178,
        67371042,
        8224,
        67117088,
        270368,
        67379232,
        8226,
        67117090,
        270370,
        67379234,
        2048,
        67110912,
        264192,
        67373056,
        2050,
        67110914,
        264194,
        67373058,
        10240,
        67119104,
        272384,
        67381248,
        10242,
        67119106,
        272386,
        67381250,
        2080,
        67110944,
        264224,
        67373088,
        2082,
        67110946,
        264226,
        67373090,
        10272,
        67119136,
        272416,
        67381280,
        10274,
        67119138,
        272418,
        67381282
      ]
    ];
    var SPTRANS = [
      [
        8520192,
        131072,
        2155872256,
        2156003840,
        8388608,
        2147615232,
        2147614720,
        2155872256,
        2147615232,
        8520192,
        8519680,
        2147484160,
        2155872768,
        8388608,
        0,
        2147614720,
        131072,
        2147483648,
        8389120,
        131584,
        2156003840,
        8519680,
        2147484160,
        8389120,
        2147483648,
        512,
        131584,
        2156003328,
        512,
        2155872768,
        2156003328,
        0,
        0,
        2156003840,
        8389120,
        2147614720,
        8520192,
        131072,
        2147484160,
        8389120,
        2156003328,
        512,
        131584,
        2155872256,
        2147615232,
        2147483648,
        2155872256,
        8519680,
        2156003840,
        131584,
        8519680,
        2155872768,
        8388608,
        2147484160,
        2147614720,
        0,
        131072,
        8388608,
        2155872768,
        8520192,
        2147483648,
        2156003328,
        512,
        2147615232
      ],
      [
        268705796,
        0,
        270336,
        268697600,
        268435460,
        8196,
        268443648,
        270336,
        8192,
        268697604,
        4,
        268443648,
        262148,
        268705792,
        268697600,
        4,
        262144,
        268443652,
        268697604,
        8192,
        270340,
        268435456,
        0,
        262148,
        268443652,
        270340,
        268705792,
        268435460,
        268435456,
        262144,
        8196,
        268705796,
        262148,
        268705792,
        268443648,
        270340,
        268705796,
        262148,
        268435460,
        0,
        268435456,
        8196,
        262144,
        268697604,
        8192,
        268435456,
        270340,
        268443652,
        268705792,
        8192,
        0,
        268435460,
        4,
        268705796,
        270336,
        268697600,
        268697604,
        262144,
        8196,
        268443648,
        268443652,
        4,
        268697600,
        270336
      ],
      [
        1090519040,
        16842816,
        64,
        1090519104,
        1073807360,
        16777216,
        1090519104,
        65600,
        16777280,
        65536,
        16842752,
        1073741824,
        1090584640,
        1073741888,
        1073741824,
        1090584576,
        0,
        1073807360,
        16842816,
        64,
        1073741888,
        1090584640,
        65536,
        1090519040,
        1090584576,
        16777280,
        1073807424,
        16842752,
        65600,
        0,
        16777216,
        1073807424,
        16842816,
        64,
        1073741824,
        65536,
        1073741888,
        1073807360,
        16842752,
        1090519104,
        0,
        16842816,
        65600,
        1090584576,
        1073807360,
        16777216,
        1090584640,
        1073741824,
        1073807424,
        1090519040,
        16777216,
        1090584640,
        65536,
        16777280,
        1090519104,
        65600,
        16777280,
        0,
        1090584576,
        1073741888,
        1090519040,
        1073807424,
        64,
        16842752
      ],
      [
        1049602,
        67109888,
        2,
        68158466,
        0,
        68157440,
        67109890,
        1048578,
        68158464,
        67108866,
        67108864,
        1026,
        67108866,
        1049602,
        1048576,
        67108864,
        68157442,
        1049600,
        1024,
        2,
        1049600,
        67109890,
        68157440,
        1024,
        1026,
        0,
        1048578,
        68158464,
        67109888,
        68157442,
        68158466,
        1048576,
        68157442,
        1026,
        1048576,
        67108866,
        1049600,
        67109888,
        2,
        68157440,
        67109890,
        0,
        1024,
        1048578,
        0,
        68157442,
        68158464,
        1024,
        67108864,
        68158466,
        1049602,
        1048576,
        68158466,
        2,
        67109888,
        1049602,
        1048578,
        1049600,
        68157440,
        67109890,
        1026,
        67108864,
        67108866,
        68158464
      ],
      [
        33554432,
        16384,
        256,
        33571080,
        33570824,
        33554688,
        16648,
        33570816,
        16384,
        8,
        33554440,
        16640,
        33554696,
        33570824,
        33571072,
        0,
        16640,
        33554432,
        16392,
        264,
        33554688,
        16648,
        0,
        33554440,
        8,
        33554696,
        33571080,
        16392,
        33570816,
        256,
        264,
        33571072,
        33571072,
        33554696,
        16392,
        33570816,
        16384,
        8,
        33554440,
        33554688,
        33554432,
        16640,
        33571080,
        0,
        16648,
        33554432,
        256,
        16392,
        33554696,
        256,
        0,
        33571080,
        33570824,
        33571072,
        264,
        16384,
        16640,
        33570824,
        33554688,
        264,
        8,
        16648,
        33570816,
        33554440
      ],
      [
        536870928,
        524304,
        0,
        537397248,
        524304,
        2048,
        536872976,
        524288,
        2064,
        537397264,
        526336,
        536870912,
        536872960,
        536870928,
        537395200,
        526352,
        524288,
        536872976,
        537395216,
        0,
        2048,
        16,
        537397248,
        537395216,
        537397264,
        537395200,
        536870912,
        2064,
        16,
        526336,
        526352,
        536872960,
        2064,
        536870912,
        536872960,
        526352,
        537397248,
        524304,
        0,
        536872960,
        536870912,
        2048,
        537395216,
        524288,
        524304,
        537397264,
        526336,
        16,
        537397264,
        526336,
        524288,
        536872976,
        536870928,
        537395200,
        526352,
        0,
        2048,
        536870928,
        536872976,
        537397248,
        537395200,
        2064,
        16,
        537395216
      ],
      [
        4096,
        128,
        4194432,
        4194305,
        4198529,
        4097,
        4224,
        0,
        4194304,
        4194433,
        129,
        4198400,
        1,
        4198528,
        4198400,
        129,
        4194433,
        4096,
        4097,
        4198529,
        0,
        4194432,
        4194305,
        4224,
        4198401,
        4225,
        4198528,
        1,
        4225,
        4198401,
        128,
        4194304,
        4225,
        4198400,
        4198401,
        129,
        4096,
        128,
        4194304,
        4198401,
        4194433,
        4225,
        4224,
        0,
        128,
        4194305,
        1,
        4194432,
        0,
        4194433,
        4194432,
        4224,
        129,
        4096,
        4198529,
        4194304,
        4198528,
        1,
        4097,
        4198529,
        4194305,
        4198528,
        4198400,
        4097
      ],
      [
        136314912,
        136347648,
        32800,
        0,
        134250496,
        2097184,
        136314880,
        136347680,
        32,
        134217728,
        2129920,
        32800,
        2129952,
        134250528,
        134217760,
        136314880,
        32768,
        2129952,
        2097184,
        134250496,
        136347680,
        134217760,
        0,
        2129920,
        134217728,
        2097152,
        134250528,
        136314912,
        2097152,
        32768,
        136347648,
        32,
        2097152,
        32768,
        134217760,
        136347680,
        32800,
        134217728,
        0,
        2129920,
        136314912,
        134250528,
        134250496,
        2097184,
        136347648,
        32,
        2097184,
        134250496,
        136347680,
        2097152,
        136314880,
        134217760,
        2129920,
        32800,
        134250528,
        136314880,
        32,
        136347648,
        2129952,
        0,
        134217728,
        136314912,
        32768,
        2129952
      ]
    ];
    function hPermOp(a, n, m) {
      var t = (a << 16 - n ^ a) & m;
      a = a ^ t ^ t >>> 16 - n;
      return a;
    }
    function intToFourBytes(iValue, b, offset) {
      b[offset++] = iValue & 255;
      b[offset++] = iValue >>> 8 & 255;
      b[offset++] = iValue >>> 16 & 255;
      b[offset++] = iValue >>> 24 & 255;
    }
    function byteToUnsigned(b) {
      var value = b;
      return value < 0 ? value + 256 : value;
    }
    function fourBytesToInt(b, offset) {
      var value = byteToUnsigned(b[offset++]);
      value |= byteToUnsigned(b[offset++]) << 8;
      value |= byteToUnsigned(b[offset++]) << 16;
      value |= byteToUnsigned(b[offset++]) << 24;
      return value;
    }
    function permOp(a, b, n, m, results) {
      var t = (a >>> n ^ b) & m;
      a ^= t << n;
      b ^= t;
      results[0] = a;
      results[1] = b;
    }
    function desSetKey(key) {
      var schedule = [];
      var c = fourBytesToInt(key, 0);
      var d = fourBytesToInt(key, 4);
      var results = [0, 0];
      permOp(d, c, 4, 252645135, results);
      d = results[0];
      c = results[1];
      c = hPermOp(c, -2, 3435921408);
      d = hPermOp(d, -2, 3435921408);
      permOp(d, c, 1, 1431655765, results);
      d = results[0];
      c = results[1];
      permOp(c, d, 8, 16711935, results);
      c = results[0];
      d = results[1];
      permOp(d, c, 1, 1431655765, results);
      d = results[0];
      c = results[1];
      d = (d & 255) << 16 | d & 65280 | (d & 16711680) >>> 16 | (c & 4026531840) >>> 4;
      c &= 268435455;
      var j = 0;
      for (var i = 0; i < 16; i++) {
        if (SHIFT2[i]) {
          c = c >>> 2 | c << 26;
          d = d >>> 2 | d << 26;
        } else {
          c = c >>> 1 | c << 27;
          d = d >>> 1 | d << 27;
        }
        c &= 268435455;
        d &= 268435455;
        var s = SKB[0][c & 63] | SKB[1][c >>> 6 & 3 | c >>> 7 & 60] | SKB[2][c >>> 13 & 15 | c >>> 14 & 48] | SKB[3][c >>> 20 & 1 | c >>> 21 & 6 | c >>> 22 & 56];
        var t = SKB[4][d & 63] | SKB[5][d >>> 7 & 3 | d >>> 8 & 60] | SKB[6][d >>> 15 & 63] | SKB[7][d >>> 21 & 15 | d >>> 22 & 48];
        schedule[j++] = t << 16 | s & 65535;
        s = s >>> 16 | t & 4294901760;
        s = s << 4 | s >>> 28;
        schedule[j++] = s;
      }
      return schedule;
    }
    function dEncrypt(el, r, s, e0, e1, sArr) {
      var v = r ^ r >>> 16;
      var u = v & e0;
      v &= e1;
      u = u ^ u << 16 ^ r ^ sArr[s];
      var t = v ^ v << 16 ^ r ^ sArr[s + 1];
      t = t >>> 4 | t << 28;
      el ^= SPTRANS[1][t & 63] | SPTRANS[3][t >>> 8 & 63] | SPTRANS[5][t >>> 16 & 63] | SPTRANS[7][t >>> 24 & 63] | SPTRANS[0][u & 63] | SPTRANS[2][u >>> 8 & 63] | SPTRANS[4][u >>> 16 & 63] | SPTRANS[6][u >>> 24 & 63];
      return el;
    }
    function body(schedule, eSwap0, eSwap1) {
      var left = 0;
      var right = 0;
      var t = 0;
      for (var j = 0; j < 25; j++) {
        for (var i = 0; i < 32; i += 4) {
          left = dEncrypt(left, right, i, eSwap0, eSwap1, schedule);
          right = dEncrypt(right, left, i + 2, eSwap0, eSwap1, schedule);
        }
        t = left;
        left = right;
        right = t;
      }
      t = right;
      right = left >>> 1 | left << 31;
      left = t >>> 1 | t << 31;
      var results = [0, 0];
      permOp(right, left, 1, 1431655765, results);
      right = results[0];
      left = results[1];
      permOp(left, right, 8, 16711935, results);
      left = results[0];
      right = results[1];
      permOp(right, left, 2, 858993459, results);
      right = results[0];
      left = results[1];
      permOp(left, right, 16, 65535, results);
      left = results[0];
      right = results[1];
      permOp(right, left, 4, 252645135, results);
      right = results[0];
      left = results[1];
      var out = [0, 0];
      out[0] = left;
      out[1] = right;
      return out;
    }
    function crypt(original, salt) {
      const orig = original instanceof Buffer ? original : Buffer.from(original);
      if (!salt) {
        throw new Error("Invalid salt value: " + salt);
      }
      var buffer = Buffer.alloc(13);
      var charZero = salt[0].charCodeAt(0);
      var charOne = salt[1].charCodeAt(0);
      buffer[0] = charZero;
      buffer[1] = charOne;
      var eSwap0 = CON_SALT[charZero];
      var eSwap1 = CON_SALT[charOne] << 4;
      var key = Buffer.alloc(8);
      for (var i = 0; i < key.length && i < orig.length; i++) {
        var iChar = orig[i];
        key[i] = iChar << 1;
      }
      var schedule = desSetKey(key);
      var out = body(schedule, eSwap0, eSwap1);
      var b = Buffer.alloc(9);
      intToFourBytes(out[0], b, 0);
      intToFourBytes(out[1], b, 4);
      b[8] = 0;
      var i = 2;
      var y = 0;
      var u = 128;
      for (; i < 13; i++) {
        var j = 0;
        var c = 0;
        for (; j < 6; j++) {
          c <<= 1;
          if ((b[y] & u) != 0) {
            c |= 1;
          }
          u >>>= 1;
          if (u == 0) {
            y++;
            u = 128;
          }
          buffer[i] = COV2CHAR[c];
        }
      }
      return buffer.toString("ascii");
    }
  }
});

// node_modules/node-firebird/lib/wire/codepages.js
var require_codepages = __commonJS({
  "node_modules/node-firebird/lib/wire/codepages.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.charsetWidthById = charsetWidthById;
    exports2.getCodec = getCodec;
    var ICU_LABELS = Object.freeze({
      WIN1250: "windows-1250",
      WIN1251: "windows-1251",
      WIN1252: "windows-1252",
      WIN1253: "windows-1253",
      WIN1254: "windows-1254",
      WIN1255: "windows-1255",
      WIN1256: "windows-1256",
      WIN1257: "windows-1257",
      WIN1258: "windows-1258",
      ISO8859_2: "iso-8859-2",
      ISO8859_3: "iso-8859-3",
      ISO8859_4: "iso-8859-4",
      ISO8859_5: "iso-8859-5",
      ISO8859_6: "iso-8859-6",
      ISO8859_7: "iso-8859-7",
      ISO8859_8: "iso-8859-8",
      ISO8859_9: "iso-8859-9",
      ISO8859_13: "iso-8859-13",
      KOI8R: "koi8-r",
      KOI8U: "koi8-u",
      DOS866: "ibm866"
    });
    var CHARSET_WIDTH_BY_ID = Object.freeze({
      3: 3,
      // UNICODE_FSS
      4: 4,
      // UTF8
      5: 2,
      // SJIS_0208
      6: 2,
      // EUCJ_0208
      44: 2,
      // KSC_5601
      56: 2,
      // BIG_5
      57: 2,
      // GB_2312
      67: 2,
      // GBK
      68: 2,
      // CP943C
      69: 4
      // GB18030
    });
    function charsetWidthById(id) {
      if (id === void 0) {
        return 1;
      }
      return CHARSET_WIDTH_BY_ID[id] || 1;
    }
    var cache = /* @__PURE__ */ new Map();
    var WIN1252_C1 = Object.freeze([
      8364,
      129,
      8218,
      402,
      8222,
      8230,
      8224,
      8225,
      710,
      8240,
      352,
      8249,
      338,
      141,
      381,
      143,
      144,
      8216,
      8217,
      8220,
      8221,
      8226,
      8211,
      8212,
      732,
      8482,
      353,
      8250,
      339,
      157,
      382,
      376
    ]);
    function buildByteToCodeTable(name, label) {
      const toCode = new Uint16Array(256);
      if (name === "WIN1252") {
        for (let i = 0; i < 256; i++) {
          toCode[i] = (i & 224) === 128 ? WIN1252_C1[i - 128] : i;
        }
        return toCode;
      }
      let decoder;
      try {
        decoder = new TextDecoder(label);
      } catch {
        throw new Error(`The requested Firebird encoding ${name} requires the ${label} ICU codec, but this Node.js runtime does not provide it. Use an official full-ICU Node.js build, or connect with encoding NONE and pass explicitly encoded Buffer values.`);
      }
      const one = Buffer.alloc(1);
      for (let i = 0; i < 256; i++) {
        one[0] = i;
        toCode[i] = decoder.decode(one).charCodeAt(0);
      }
      return toCode;
    }
    function buildCodec(name) {
      const label = ICU_LABELS[name];
      if (!label) {
        return null;
      }
      const toCode = buildByteToCodeTable(name, label);
      const toByte = /* @__PURE__ */ new Map();
      for (let i = 0; i < 256; i++) {
        const ch = String.fromCharCode(toCode[i]);
        if (ch !== "\uFFFD" && !toByte.has(ch)) {
          toByte.set(ch, i);
        }
      }
      return {
        name,
        decode(buffer) {
          const codes = new Array(buffer.length);
          for (let i = 0; i < buffer.length; i++) {
            codes[i] = toCode[buffer[i]];
          }
          const CHUNK = 4096;
          if (codes.length <= CHUNK) {
            return String.fromCharCode(...codes);
          }
          let out = "";
          for (let i = 0; i < codes.length; i += CHUNK) {
            out += String.fromCharCode(...codes.slice(i, i + CHUNK));
          }
          return out;
        },
        encode(value) {
          const out = Buffer.alloc(value.length);
          for (let i = 0; i < value.length; i++) {
            const b = toByte.get(value[i]);
            out[i] = b === void 0 ? 63 : b;
          }
          return out;
        }
      };
    }
    function getCodec(charsetName) {
      if (!charsetName) {
        return null;
      }
      const name = String(charsetName).toUpperCase();
      let codec = cache.get(name);
      if (codec === void 0) {
        codec = buildCodec(name);
        cache.set(name, codec);
      }
      return codec;
    }
  }
});

// node_modules/node-firebird/lib/firebird.msg.json
var require_firebird_msg = __commonJS({
  "node_modules/node-firebird/lib/firebird.msg.json"(exports2, module2) {
    module2.exports = {
      "335544321": "Arithmetic exception, numeric overflow, or string truncation",
      "335544322": "Invalid database key",
      "335544323": "File @1 is not a valid database",
      "335544324": "Invalid database handle (no active connection)",
      "335544325": "Bad parameters on attach or create database",
      "335544326": "Unrecognized database parameter block",
      "335544327": "Invalid request handle",
      "335544328": "Invalid BLOB handle",
      "335544329": "Invalid BLOB ID",
      "335544330": "Invalid parameter in transaction parameter block",
      "335544331": "Invalid format for transaction parameter block",
      "335544332": "Invalid transaction handle (expecting explicit transaction start)",
      "335544333": "Internal Firebird consistency check (@1)",
      "335544334": 'Conversion error from string "@1"',
      "335544335": "Database file appears corrupt (@1)",
      "335544336": "Deadlock",
      "335544337": "Attempt to start more than @1 transactions",
      "335544338": "No match for first value expression",
      "335544339": "Information type inappropriate for object specified",
      "335544340": "No information of this type available for object specified",
      "335544341": "Unknown information item",
      "335544342": "Action cancelled by trigger (@1) to preserve data integrity",
      "335544343": "Invalid request BLR at offset @1",
      "335544344": 'I/O error during "@1" operation for file "@2"',
      "335544345": "Lock conflict on no wait transaction",
      "335544346": "Corrupt system table",
      "335544347": 'Validation error for column @1, value "@2"',
      "335544348": "No current record for fetch operation",
      "335544349": "Attempt to store duplicate value (visible to active transactions) in unique index @1",
      "335544350": "Program attempted to exit without finishing database",
      "335544351": "Unsuccessful metadata update",
      "335544352": "No permission for @1 access to @2 @3",
      "335544353": "Transaction is not in limbo",
      "335544354": "Invalid database key",
      "335544355": "BLOB was not closed",
      "335544356": "Metadata is obsolete",
      "335544357": "Cannot disconnect database with open transactions (@1 active)",
      "335544358": "Message length error (encountered @1, expected @2)",
      "335544359": "Attempted update of read-only column @1",
      "335544360": "Attempted update of read-only table",
      "335544361": "Attempted update during read-only transaction",
      "335544362": "Cannot update read-only view @1",
      "335544363": "No transaction for request",
      "335544364": "Request synchronization error",
      "335544365": "Request referenced an unavailable database",
      "335544366": "Segment buffer length shorter than expected",
      "335544367": "Attempted retrieval of more segments than exist",
      "335544368": "Attempted invalid operation on a BLOB",
      "335544369": "Attempted read of a new, open BLOB",
      "335544370": "Attempted action on BLOB outside transaction",
      "335544371": "Attempted write to read-only BLOB",
      "335544372": "Attempted reference to BLOB in unavailable database",
      "335544373": "Operating system directive @1 failed",
      "335544374": "Attempt to fetch past the last record in a record stream",
      "335544375": "Unavailable database",
      "335544376": "Table @1 was omitted from the transaction reserving list",
      "335544377": "Request includes a DSRI extension not supported in this implementation",
      "335544378": "Feature is not supported",
      "335544379": "Unsupported on-disk structure for file @1; found @2.@3, support @4.@5",
      "335544380": "Wrong number of arguments on call",
      "335544381": "Implementation limit exceeded",
      "335544382": "@1",
      "335544383": "Unrecoverable conflict with limbo transaction @1",
      "335544384": "Internal error",
      "335544385": "Internal error",
      "335544386": "Too many requests",
      "335544387": "Internal error",
      "335544388": "Block size exceeds implementation restriction",
      "335544389": "Buffer exhausted",
      "335544390": "BLR syntax error: expected @1 at offset @2, encountered @3",
      "335544391": "Buffer in use",
      "335544392": "Internal error",
      "335544393": "Request in use",
      "335544394": "Incompatible version of on-disk structure",
      "335544395": "Table @1 is not defined",
      "335544396": "Column @1 is not defined in table @2",
      "335544397": "Internal error",
      "335544398": "Internal error",
      "335544399": "Internal error",
      "335544400": "Internal error",
      "335544401": "Internal error",
      "335544402": "Internal error",
      "335544403": "Page @1 is of wrong type (expected @2, found @3)",
      "335544404": "Database corrupted",
      "335544405": "Checksum error on database page @1",
      "335544406": "Index is broken",
      "335544407": "Database handle not zero",
      "335544408": "Transaction handle not zero",
      "335544409": "Transaction--request mismatch (synchronization error)",
      "335544410": "Bad handle count",
      "335544411": "Wrong version of transaction parameter block",
      "335544412": "Unsupported BLR version (expected @1, encountered @2)",
      "335544413": "Wrong version of database parameter block",
      "335544414": "BLOB and array data types are not supported for @1 operation",
      "335544415": "Database corrupted",
      "335544416": "Internal error",
      "335544417": "Internal error",
      "335544418": "Transaction in limbo",
      "335544419": "Transaction not in limbo",
      "335544420": "Transaction outstanding",
      "335544421": "Connection rejected by remote interface",
      "335544422": "Internal error",
      "335544423": "Internal error",
      "335544424": "No lock manager available",
      "335544425": "Context already in use (BLR error)",
      "335544426": "Context not defined (BLR error)",
      "335544427": "Data operation not supported",
      "335544428": "Undefined message number",
      "335544429": "Undefined parameter number",
      "335544430": "Unable to allocate memory from operating system",
      "335544431": "Blocking signal has been received",
      "335544432": "Lock manager error",
      "335544433": 'Communication error with journal "@1"',
      "335544434": "Key size exceeds implementation restriction for index @1",
      "335544435": "Null segment of UNIQUE KEY",
      "335544436": "SQL error code = @1",
      "335544437": "Wrong DYN version",
      "335544438": "Function @1 is not defined",
      "335544439": "Function @1 could not be matched",
      "335544440": "-",
      "335544441": "Database detach completed with errors",
      "335544442": "Database system cannot read argument @1",
      "335544443": "Database system cannot write argument @1",
      "335544444": "Operation not supported",
      "335544445": "@1 extension error",
      "335544446": "Not updatable",
      "335544447": "No rollback performed",
      "335544448": "[no associated message]",
      "335544449": "[no associated message]",
      "335544450": "@1",
      "335544451": "Update conflicts with concurrent update",
      "335544452": "Product @1 is not licensed",
      "335544453": "Object @1 is in use",
      "335544454": "Filter not found to convert type @1 to type @2",
      "335544455": "Cannot attach active shadow file",
      "335544456": "Invalid slice description language at offset @1",
      "335544457": "Subscript out of bounds",
      "335544458": "Column not array or invalid dimensions (expected @1, encountered @2)",
      "335544459": "Record from transaction @1 is stuck in limbo",
      "335544460": "A file in manual shadow @1 is unavailable",
      "335544461": "Secondary server attachments cannot validate databases",
      "335544462": "Secondary server attachments cannot start journaling",
      "335544463": "Generator @1 is not defined",
      "335544464": "Secondary server attachments cannot start logging",
      "335544465": "Invalid BLOB type for operation",
      "335544466": "Violation of FOREIGN KEY constraint @1 on table @2",
      "335544467": "Minor version too high found @1 expected @2",
      "335544468": "Transaction @1 is @2",
      "335544469": "Transaction marked invalid and cannot be committed",
      "335544470": "Cache buffer for page @1 invalid",
      "335544471": "There is no index in table @1 with id @2",
      "335544472": "Your user name and password are not defined. Ask your database administrator to set up a Firebird login.",
      "335544473": "Invalid bookmark handle",
      "335544474": "Invalid lock level @1",
      "335544475": "Lock on table @1 conflicts with existing lock",
      "335544476": "Requested record lock conflicts with existing lock",
      "335544477": "Maximum indexes per table (@1) exceeded",
      "335544478": "Enable journal for database before starting online dump",
      "335544479": "Online dump failure. Retry dump",
      "335544480": "An online dump is already in progress",
      "335544481": "No more disk/tape space.  Cannot continue online dump",
      "335544482": "Journaling allowed only if database has Write-ahead Log",
      "335544483": "Maximum number of online dump files that can be specified is 16",
      "335544484": "Error in opening Write-ahead Log file during recovery",
      "335544485": "Invalid statement handle",
      "335544486": "Write-ahead log subsystem failure",
      "335544487": "WAL Writer error",
      "335544488": "Log file header of @1 too small",
      "335544489": "Invalid version of log file @1",
      "335544490": "Log file @1 not latest in the chain but open flag still set",
      "335544491": "Log file @1 not closed properly; database recovery may be required",
      "335544492": "Database name in the log file @1 is different",
      "335544493": "Unexpected end of log file @1 at offset @2",
      "335544494": "Incomplete log record at offset @1 in log file @2",
      "335544495": "Log record header too small at offset @1 in log file @2",
      "335544496": "Log block too small at offset @1 in log file @2",
      "335544497": "Illegal attempt to attach to an uninitialized WAL segment for @1",
      "335544498": "Invalid WAL parameter block option @1",
      "335544499": "Cannot roll over to the next log file @1",
      "335544500": "Database does not use Write-ahead Log",
      "335544501": "Cannot drop log file when journaling is enabled",
      "335544502": "Reference to invalid stream number",
      "335544503": "WAL subsystem encountered error",
      "335544504": "WAL subsystem corrupted",
      "335544505": "Must specify archive file when enabling long term journal for databases with round-robin log files",
      "335544506": "Database @1 shutdown in progress",
      "335544507": "Refresh range number @1 already in use",
      "335544508": "Refresh range number @1 not found",
      "335544509": "CHARACTER SET @1 is not defined",
      "335544510": "Lock time-out on wait transaction",
      "335544511": "Procedure @1 is not defined",
      "335544512": "Parameter mismatch for procedure @1",
      "335544513": "Database @1: WAL subsystem bug for pid @2\n@3",
      "335544514": "Could not expand the WAL segment for database @1",
      "335544515": "Status code @1 unknown",
      "335544516": "Exception @1 not defined",
      "335544517": "Exception @1",
      "335544518": "Restart shared cache manager",
      "335544519": "Invalid lock handle",
      "335544520": "Long-term journaling already enabled",
      "335544521": "Unable to roll over please see Firebird log.",
      "335544522": "WAL I/O error.  Please see Firebird log.",
      "335544523": "WAL writer - Journal server communication error.  Please see Firebird log.",
      "335544524": "WAL buffers cannot be increased.  Please see Firebird log.",
      "335544525": "WAL setup error.  Please see Firebird log.",
      "335544526": "Obsolete",
      "335544527": "Cannot start WAL writer for the database @1",
      "335544528": "Database @1 shutdown",
      "335544529": "Cannot modify an existing user privilege",
      "335544530": "Cannot delete PRIMARY KEY being used in FOREIGN KEY definition.",
      "335544531": "Column used in a PRIMARY constraint must be NOT NULL.",
      "335544532": "Name of Referential Constraint not defined in constraints table.",
      "335544533": "Non-existent PRIMARY or UNIQUE KEY specified for FOREIGN KEY.",
      "335544534": "Cannot update constraints (RDB$REF_CONSTRAINTS).",
      "335544535": "Cannot update constraints (RDB$CHECK_CONSTRAINTS).",
      "335544536": "Cannot delete CHECK constraint entry (RDB$CHECK_CONSTRAINTS)",
      "335544537": "Cannot delete index segment used by an Integrity Constraint",
      "335544538": "Cannot update index segment used by an Integrity Constraint",
      "335544539": "Cannot delete index used by an Integrity Constraint",
      "335544540": "Cannot modify index used by an Integrity Constraint",
      "335544541": "Cannot delete trigger used by a CHECK Constraint",
      "335544542": "Cannot update trigger used by a CHECK Constraint",
      "335544543": "Cannot delete column being used in an Integrity Constraint.",
      "335544544": "Cannot rename column being used in an Integrity Constraint.",
      "335544545": "Cannot update constraints (RDB$RELATION_CONSTRAINTS).",
      "335544546": "Cannot define constraints on views",
      "335544547": "Internal Firebird consistency check (invalid RDB$CONSTRAINT_TYPE)",
      "335544548": "Attempt to define a second PRIMARY KEY for the same table",
      "335544549": "Cannot modify or erase a system trigger",
      "335544550": "Only the owner of a table may reassign ownership",
      "335544551": "Could not find object for GRANT",
      "335544552": "Could not find column for GRANT",
      "335544553": "User does not have GRANT privileges for operation",
      "335544554": "Object has non-SQL security class defined",
      "335544555": "Column has non-SQL security class defined",
      "335544556": "Write-ahead Log without shared cache configuration not allowed",
      "335544557": "Database shutdown unsuccessful",
      "335544558": "Operation violates CHECK constraint @1 on view or table @2",
      "335544559": "Invalid service handle",
      "335544560": "Database @1 shutdown in @2 seconds",
      "335544561": "Wrong version of service parameter block",
      "335544562": "Unrecognized service parameter block",
      "335544563": "Service @1 is not defined",
      "335544564": "Long-term journaling not enabled",
      "335544565": "Cannot transliterate character between character sets",
      "335544566": "WAL defined; Cache Manager must be started first",
      "335544567": "Overflow log specification required for round-robin log",
      "335544568": "Implementation of text subtype @1 not located.",
      "335544569": "Dynamic SQL Error",
      "335544570": "Invalid command",
      "335544571": "Data type for constant unknown",
      "335544572": "Invalid cursor reference",
      "335544573": "Data type unknown",
      "335544574": "Invalid cursor declaration",
      "335544575": "Cursor @1 is not updatable",
      "335544576": "Attempt to reopen an open cursor",
      "335544577": "Attempt to reclose a closed cursor",
      "335544578": "Column unknown",
      "335544579": "Internal error",
      "335544580": "Table unknown",
      "335544581": "Procedure unknown",
      "335544582": "Request unknown",
      "335544583": "SQLDA error",
      "335544584": "Count of read-write columns does not equal count of values",
      "335544585": "Invalid statement handle",
      "335544586": "Function unknown",
      "335544587": "Column is not a BLOB",
      "335544588": "COLLATION @1 for CHARACTER SET @2 is not defined",
      "335544589": "COLLATION @1 is not valid for specified CHARACTER SET",
      "335544590": "Option specified more than once",
      "335544591": "Unknown transaction option",
      "335544592": "Invalid array reference",
      "335544593": "Array declared with too many dimensions",
      "335544594": "Illegal array dimension range",
      "335544595": "Trigger unknown",
      "335544596": "Subselect illegal in this context",
      "335544597": "Cannot prepare a CREATE DATABASE statement",
      "335544598": "Must specify column name for view select expression",
      "335544599": "Number of columns does not match select list",
      "335544600": "Only simple column names permitted for VIEW WITH CHECK OPTION",
      "335544601": "No WHERE clause for VIEW WITH CHECK OPTION",
      "335544602": "Only one table allowed for VIEW WITH CHECK OPTION",
      "335544603": "DISTINCT, GROUP or HAVING not permitted for VIEW WITH CHECK OPTION",
      "335544604": "FOREIGN KEY column count does not match PRIMARY KEY",
      "335544605": "No subqueries permitted for VIEW WITH CHECK OPTION",
      "335544606": "Expression evaluation not supported",
      "335544607": "Gen.c: node not supported",
      "335544608": "Unexpected end of command",
      "335544609": "INDEX @1",
      "335544610": "EXCEPTION @1",
      "335544611": "COLUMN @1",
      "335544612": "Token unknown",
      "335544613": "Union not supported",
      "335544614": "Unsupported DSQL construct",
      "335544615": "Column used with aggregate",
      "335544616": "Invalid column reference",
      "335544617": "Invalid ORDER BY clause",
      "335544618": "Return mode by value not allowed for this data type",
      "335544619": "External functions cannot have more than 10 parameters",
      "335544620": "Alias @1 conflicts with an alias in the same statement",
      "335544621": "Alias @1 conflicts with a procedure in the same statement",
      "335544622": "Alias @1 conflicts with a table in the same statement",
      "335544623": "Illegal use of keyword VALUE",
      "335544624": "Segment count of 0 defined for index @1",
      "335544625": "A node name is not permitted in a secondary, shadow, cache or log file name",
      "335544626": "TABLE @1",
      "335544627": "PROCEDURE @1",
      "335544628": "Cannot create index @1",
      "335544629": "Write-ahead Log with shadowing configuration not allowed",
      "335544630": "There are @1 dependencies",
      "335544631": "Too many keys defined for index @1",
      "335544632": "Preceding file did not specify length, so @1 must include starting page number",
      "335544633": "Shadow number must be a positive integer",
      "335544634": "Token unknown - line @1, column @2",
      "335544635": "There is no alias or table named @1 at this scope level",
      "335544636": "There is no index @1 for table @2",
      "335544637": "Table or procedure @1 is not referenced in plan",
      "335544638": "Table or procedure @1 is referenced more than once in plan; use aliases to distinguish",
      "335544639": "Table or procedure @1 is referenced in the plan but not the from list",
      "335544640": "Invalid use of CHARACTER SET or COLLATE",
      "335544641": "Specified domain or source column @1 does not exist",
      "335544642": "Index @1 cannot be used in the specified plan",
      "335544643": "The table @1 is referenced twice; use aliases to differentiate",
      "335544644": "Attempt to fetch before the first record in a record stream",
      "335544645": "The current position is on a crack",
      "335544646": "Database or file exists",
      "335544647": "Invalid comparison operator for find operation",
      "335544648": "Connection lost to pipe server",
      "335544649": "Bad checksum",
      "335544650": "Wrong page type",
      "335544651": "Cannot insert because the file is readonly or is on a read only medium.",
      "335544652": "Multiple rows in singleton select",
      "335544653": "Cannot attach to password database",
      "335544654": "Cannot start transaction for password database",
      "335544655": "Invalid direction for find operation",
      "335544656": "Variable @1 conflicts with parameter in same procedure",
      "335544657": "Array/BLOB/DATE data types not allowed in arithmetic",
      "335544658": "@1 is not a valid base table of the specified view",
      "335544659": "Table or procedure @1 is referenced twice in view; use an alias to distinguish",
      "335544660": "View @1 has more than one base table; use aliases to distinguish",
      "335544661": "Cannot add index, index root page is full.",
      "335544662": "BLOB SUB_TYPE @1 is not defined",
      "335544663": "Too many concurrent executions of the same request",
      "335544664": "Duplicate specification of @1 - not supported",
      "335544665": "Violation of PRIMARY or UNIQUE KEY constraint @1 on table @2",
      "335544666": "Server version too old to support all CREATE DATABASE options",
      "335544667": "Drop database completed with errors",
      "335544668": "Procedure @1 does not return any values",
      "335544669": "Count of column list and variable list do not match",
      "335544670": "Attempt to index BLOB column in index @1",
      "335544671": "Attempt to index array column in index @1",
      "335544672": "Too few key columns found for index @1 (incorrect column name?)",
      "335544673": "Cannot delete",
      "335544674": "Last column in a table cannot be deleted",
      "335544675": "Sort error",
      "335544676": "Sort error: not enough memory",
      "335544677": "Too many versions",
      "335544678": "Invalid key position",
      "335544679": "Segments not allowed in expression index @1",
      "335544680": "Sort error: corruption in data structure",
      "335544681": "New record size of @1 bytes is too big",
      "335544682": "Inappropriate self-reference of column",
      "335544683": "Request depth exceeded. (Recursive definition?)",
      "335544684": "Cannot access column @1 in view @2",
      "335544685": "Dbkey not available for multi-table views",
      "335544686": "Journal file wrong format",
      "335544687": "Intermediate journal file full",
      "335544688": "The prepare statement identifies a prepare statement with an open cursor",
      "335544689": "Firebird error",
      "335544690": "Cache redefined",
      "335544691": "Insufficient memory to allocate page buffer cache",
      "335544692": "Log redefined",
      "335544693": "Log size too small",
      "335544694": "Log partition size too small",
      "335544695": "Partitions not supported in series of log file specification",
      "335544696": "Total length of a partitioned log must be specified",
      "335544697": "Precision must be from 1 to 18",
      "335544698": "Scale must be between zero and precision",
      "335544699": "Short integer expected",
      "335544700": "Long integer expected",
      "335544701": "Unsigned short integer expected",
      "335544702": "Invalid ESCAPE sequence",
      "335544703": "Service @1 does not have an associated executable",
      "335544704": "Failed to locate host machine.",
      "335544705": "Undefined service @1/@2.",
      "335544706": "The specified name was not found in the hosts file or Domain Name Services.",
      "335544707": "User does not have GRANT privileges on base table/view for operation",
      "335544708": "Ambiguous column reference.",
      "335544709": "Invalid aggregate reference",
      "335544710": "Navigational stream @1 references a view with more than one base table",
      "335544711": "Attempt to execute an unprepared dynamic SQL statement.",
      "335544712": "Positive value expected",
      "335544713": "Incorrect values within SQLDA structure",
      "335544714": "Invalid blob id",
      "335544715": "Operation not supported for EXTERNAL FILE table @1",
      "335544716": "Service is currently busy: @1",
      "335544717": "Stack size insufficient to execute current request",
      "335544718": "Invalid key for find operation",
      "335544719": "Error initializing the network software.",
      "335544720": "Unable to load required library @1.",
      "335544721": 'Unable to complete network request to host "@1".',
      "335544722": "Failed to establish a connection.",
      "335544723": "Error while listening for an incoming connection.",
      "335544724": "Failed to establish a secondary connection for event processing.",
      "335544725": "Error while listening for an incoming event connection request.",
      "335544726": "Error reading data from the connection.",
      "335544727": "Error writing data to the connection.",
      "335544728": "Cannot deactivate index used by an integrity constraint",
      "335544729": "Cannot deactivate index used by a PRIMARY/UNIQUE constraint",
      "335544730": "Client/Server Express not supported in this release",
      "335544731": "[no associated message]",
      "335544732": "Access to databases on file servers is not supported.",
      "335544733": "Error while trying to create file",
      "335544734": "Error while trying to open file",
      "335544735": "Error while trying to close file",
      "335544736": "Error while trying to read from file",
      "335544737": "Error while trying to write to file",
      "335544738": "Error while trying to delete file",
      "335544739": "Error while trying to access file",
      "335544740": "A fatal exception occurred during the execution of a user defined function.",
      "335544741": "Connection lost to database",
      "335544742": "User cannot write to RDB$USER_PRIVILEGES",
      "335544743": "Token size exceeds limit",
      "335544744": "Maximum user count exceeded.  Contact your database administrator.",
      "335544745": "Your login @1 is same as one of the SQL role name. Ask your database administrator to set up a valid Firebird login.",
      "335544746": '"REFERENCES table" without "(column)" requires PRIMARY KEY on referenced table',
      "335544747": "The username entered is too long.  Maximum length is 31 bytes.",
      "335544748": "The password specified is too long.  Maximum length is 8 bytes.",
      "335544749": "A username is required for this operation.",
      "335544750": "A password is required for this operation",
      "335544751": "The network protocol specified is invalid",
      "335544752": "A duplicate user name was found in the security database",
      "335544753": "The user name specified was not found in the security database",
      "335544754": "An error occurred while attempting to add the user.",
      "335544755": "An error occurred while attempting to modify the user record.",
      "335544756": "An error occurred while attempting to delete the user record.",
      "335544757": "An error occurred while updating the security database.",
      "335544758": "Sort record size of @1 bytes is too big",
      "335544759": "Can not define a not null column with NULL as default value",
      "335544760": "Invalid clause --- '@1'",
      "335544761": "Too many open handles to database",
      "335544762": "Size of optimizer block exceeded",
      "335544763": "A string constant is delimited by double quotes",
      "335544764": "DATE must be changed to TIMESTAMP",
      "335544765": "Attempted update on read-only database",
      "335544766": "SQL dialect @1 is not supported in this database",
      "335544767": "A fatal exception occurred during the execution of a blob filter.",
      "335544768": "Access violation.  The code attempted to access a virtual address without privilege to do so.",
      "335544769": "Datatype misalignment.  The attempted to read or write a value that was not stored on a memory boundary.",
      "335544770": "Array bounds exceeded.  The code attempted to access an array element that is out of bounds.",
      "335544771": "Float denormal operand.  One of the floating-point operands is too small to represent a standard float value.",
      "335544772": "Floating-point divide by zero.  The code attempted to divide a floating-point value by zero.",
      "335544773": "Floating-point inexact result.  The result of a floating-point operation cannot be represented as a decimal fraction.",
      "335544774": "Floating-point invalid operand.  An indeterminant error occurred during a floating-point operation.",
      "335544775": "Floating-point overflow.  The exponent of a floating-point operation is greater than the magnitude allowed.",
      "335544776": "Floating-point stack check.  The stack overflowed or underflowed as the result of a floating-point operation.",
      "335544777": "Floating-point underflow.  The exponent of a floating-point operation is less than the magnitude allowed.",
      "335544778": "Integer divide by zero.  The code attempted to divide an integer value by an integer divisor of zero.",
      "335544779": "Integer overflow.  The result of an integer operation caused the most significant bit of the result to carry.",
      "335544780": "An exception occurred that does not have a description.  Exception number @1.",
      "335544781": "Stack overflow.  The resource requirements of the runtime stack have exceeded the memory available to it.",
      "335544782": "Segmentation Fault. The code attempted to access memory without privileges.",
      "335544783": "Illegal Instruction. The Code attempted to perform an illegal operation.",
      "335544784": "Bus Error. The Code caused a system bus error.",
      "335544785": "Floating Point Error. The Code caused an Arithmetic Exception or a floating point exception.",
      "335544786": "Cannot delete rows from external files.",
      "335544787": "Cannot update rows in external files.",
      "335544788": "Unable to perform operation",
      "335544789": "Specified EXTRACT part does not exist in input datatype",
      "335544790": "Service @1 requires SYSDBA permissions.  Reattach to the Service Manager using the SYSDBA account.",
      "335544791": "The file @1 is currently in use by another process.  Try again later.",
      "335544792": "Cannot attach to services manager",
      "335544793": "Metadata update statement is not allowed by the current database SQL dialect @1",
      "335544794": "Operation was cancelled",
      "335544795": "Unexpected item in service parameter block, expected @1",
      "335544796": "Client SQL dialect @1 does not support reference to @2 datatype",
      "335544797": "User name and password are required while attaching to the services manager",
      "335544798": "You created an indirect dependency on uncommitted metadata. You must roll back the current transaction.",
      "335544799": "The service name was not specified.",
      "335544800": "Too many Contexts of Relation/Procedure/Views. Maximum allowed is 256",
      "335544801": "Data type not supported for arithmetic",
      "335544802": "Database dialect being changed from 3 to 1",
      "335544803": "Database dialect not changed.",
      "335544804": "Unable to create database @1",
      "335544805": "Database dialect @1 is not a valid dialect.",
      "335544806": "Valid database dialects are @1.",
      "335544807": "SQL warning code = @1",
      "335544808": "DATE data type is now called TIMESTAMP",
      "335544809": "Function @1 is in @2, which is not in a permitted directory for external functions.",
      "335544810": "Value exceeds the range for valid dates",
      "335544811": "Passed client dialect @1 is not a valid dialect.",
      "335544812": "Valid client dialects are @1.",
      "335544813": "Unsupported field type specified in BETWEEN predicate.",
      "335544814": "Services functionality will be supported in a later version  of the product",
      "335544815": "GENERATOR @1",
      "335544816": "Function @1",
      "335544817": "Invalid parameter to FETCH or FIRST. Only integers >= 0 are allowed.",
      "335544818": "Invalid parameter to OFFSET or SKIP. Only integers >= 0 are allowed.",
      "335544819": "File exceeded maximum size of 2GB.  Add another database file or use a 64 bit I/O version of Firebird.",
      "335544820": "Unable to find savepoint with name @1 in transaction context",
      "335544821": "Invalid column position used in the @1 clause",
      "335544822": "Cannot use an aggregate or window function in a WHERE clause, use HAVING (for aggregate only) instead",
      "335544823": "Cannot use an aggregate or window function in a GROUP BY clause",
      "335544824": "Invalid expression in the @1 (not contained in either an aggregate function or the GROUP BY clause)",
      "335544825": "Invalid expression in the @1 (neither an aggregate function nor a part of the GROUP BY clause)",
      "335544826": "Nested aggregate and window functions are not allowed",
      "335544827": "Invalid argument in EXECUTE STATEMENT - cannot convert to string",
      "335544828": "Wrong request type in EXECUTE STATEMENT '@1'",
      "335544829": "Variable type (position @1) in EXECUTE STATEMENT '@2' INTO does not match returned column type",
      "335544830": "Too many recursion levels of EXECUTE STATEMENT",
      "335544831": "Use of @1 at location @2 is not allowed by server configuration",
      "335544832": "Cannot change difference file name while database is in backup mode",
      "335544833": "Physical backup is not allowed while Write-Ahead Log is in use",
      "335544834": "Cursor is not open",
      "335544835": 'Target shutdown mode is invalid for database "@1"',
      "335544836": "Concatenation overflow. Resulting string cannot exceed 32765 bytes in length.",
      "335544837": "Invalid offset parameter @1 to SUBSTRING. Only positive integers are allowed.",
      "335544838": "Foreign key reference target does not exist",
      "335544839": "Foreign key references are present for the record",
      "335544840": "Cannot update",
      "335544841": "Cursor is already open",
      "335544842": "@1",
      "335544843": "Context variable '@1' is not found in namespace '@2'",
      "335544844": "Invalid namespace name '@1' passed to @2",
      "335544845": "Too many context variables",
      "335544846": "Invalid argument passed to @1",
      "335544847": "BLR syntax error. Identifier @1... is too long",
      "335544848": "Exception @1",
      "335544849": "Malformed string",
      "335544850": "Output parameter mismatch for procedure @1",
      "335544851": "Unexpected end of command - line @1, column @2",
      "335544852": "Partner index segment no @1 has incompatible data type",
      "335544853": "Invalid length parameter @1 to SUBSTRING. Negative integers are not allowed.",
      "335544854": "CHARACTER SET @1 is not installed",
      "335544855": "COLLATION @1 for CHARACTER SET @2 is not installed",
      "335544856": "Connection shutdown",
      "335544857": "Maximum BLOB size exceeded",
      "335544858": "Can't have relation with only computed fields or constraints",
      "335544859": "Time precision exceeds allowed range (0-@1)",
      "335544860": "Unsupported conversion to target type BLOB (subtype @1)",
      "335544861": "Unsupported conversion to target type ARRAY",
      "335544862": "Stream does not support record locking",
      "335544863": "Cannot create foreign key constraint @1. Partner index does not exist or is inactive.",
      "335544864": "Transactions count exceeded. Perform backup and restore to make database operable again",
      "335544865": "Column has been unexpectedly deleted",
      "335544866": "@1 cannot depend on @2",
      "335544867": "Blob sub_types bigger than 1 (text) are for internal use only",
      "335544868": "Procedure @1 is not selectable (it does not contain a SUSPEND statement)",
      "335544869": "Datatype @1 is not supported for sorting operation",
      "335544870": "COLLATION @1",
      "335544871": "DOMAIN @1",
      "335544872": "Domain @1 is not defined",
      "335544873": "Array data type can use up to @1 dimensions",
      "335544874": "A multi database transaction cannot span more than @1 databases",
      "335544875": "Bad debug info format",
      "335544876": "Error while parsing procedure @1's BLR",
      "335544877": "Index key too big",
      "335544878": "Concurrent transaction number is @1",
      "335544879": 'Validation error for variable @1, value "@2"',
      "335544880": 'Validation error for @1, value "@2"',
      "335544881": "Difference file name should be set explicitly for database on raw device",
      "335544882": "Login name too long (@1 characters, maximum allowed @2)",
      "335544883": "Column @1 is not defined in procedure @2",
      "335544884": "Invalid SIMILAR TO pattern",
      "335544885": "Invalid TEB format",
      "335544886": "Found more than one transaction isolation in TPB",
      "335544887": "Table reservation lock type @1 requires table name before in TPB",
      "335544888": "Found more than one @1 specification in TPB",
      "335544889": "Option @1 requires READ COMMITTED isolation in TPB",
      "335544890": "Option @1 is not valid if @2 was used previously in TPB",
      "335544891": "Table name length missing after table reservation @1 in TPB",
      "335544892": "Table name length @1 is too long after table reservation @2 in TPB",
      "335544893": "Table name length @1 without table name after table reservation @2 in TPB",
      "335544894": "Table name length @1 goes beyond the remaining TPB size after table reservation @2",
      "335544895": "Table name length is zero after table reservation @1 in TPB",
      "335544896": "Table or view @1 not defined in system tables after table reservation @2 in TPB",
      "335544897": "Base table or view @1 for view @2 not defined in system tables after table reservation @3 in TPB",
      "335544898": "Option length missing after option @1 in TPB",
      "335544899": "Option length @1 without value after option @2 in TPB",
      "335544900": "Option length @1 goes beyond the remaining TPB size after option @2",
      "335544901": "Option length is zero after table reservation @1 in TPB",
      "335544902": "Option length @1 exceeds the range for option @2 in TPB",
      "335544903": "Option value @1 is invalid for the option @2 in TPB",
      "335544904": "Preserving previous table reservation @1 for table @2, stronger than new @3 in TPB",
      "335544905": "Table reservation @1 for table @2 already specified and is stronger than new @3 in TPB",
      "335544906": "Table reservation reached maximum recursion of @1 when expanding views in TPB",
      "335544907": "Table reservation in TPB cannot be applied to @1 because it's a virtual table",
      "335544908": "Table reservation in TPB cannot be applied to @1 because it's a system table",
      "335544909": "Table reservation @1 or @2 in TPB cannot be applied to @3 because it's a temporary table",
      "335544910": "Cannot set the transaction in read only mode after a table reservation isc_tpb_lock_write in TPB",
      "335544911": "Cannot take a table reservation isc_tpb_lock_write in TPB because the transaction is in read only mode",
      "335544912": "Value exceeds the range for a valid time",
      "335544913": "Value exceeds the range for valid timestamps",
      "335544914": "String right truncation",
      "335544915": "Blob truncation when converting to a string: length limit exceeded",
      "335544916": "Numeric value is out of range",
      "335544917": "Firebird shutdown is still in progress after the specified timeout",
      "335544918": "Attachment handle is busy",
      "335544919": "Bad written UDF detected: pointer returned in FREE_IT function was not allocated by ib_util_malloc",
      "335544920": "External Data Source provider '@1' not found",
      "335544921": "Execute statement error at @1 :\n@2Data source : @3",
      "335544922": "Execute statement preprocess SQL error",
      "335544923": "Statement expected",
      "335544924": "Parameter name expected",
      "335544925": "Unclosed comment found near '@1'",
      "335544926": "Execute statement error at @1 :\n@2Statement : @3\nData source : @4",
      "335544927": "Input parameters mismatch",
      "335544928": "Output parameters mismatch",
      "335544929": "Input parameter '@1' have no value set",
      "335544930": "BLR stream length @1 exceeds implementation limit @2",
      "335544931": "Monitoring table space exhausted",
      "335544932": "Module name or entrypoint could not be found",
      "335544933": "Nothing to cancel",
      "335544934": "Ib_util library has not been loaded to deallocate memory returned by FREE_IT function",
      "335544935": "Cannot have circular dependencies with computed fields",
      "335544936": "Security database error",
      "335544937": "Invalid data type in DATE/TIME/TIMESTAMP addition or subtraction in add_datettime()",
      "335544938": "Only a TIME value can be added to a DATE value",
      "335544939": "Only a DATE value can be added to a TIME value",
      "335544940": "TIMESTAMP values can be subtracted only from another TIMESTAMP value",
      "335544941": "Only one operand can be of type TIMESTAMP",
      "335544942": "Only HOUR, MINUTE, SECOND and MILLISECOND can be extracted from TIME values",
      "335544943": "HOUR, MINUTE, SECOND and MILLISECOND cannot be extracted from DATE values",
      "335544944": "Invalid argument for EXTRACT() not being of DATE/TIME/TIMESTAMP type",
      "335544945": "Arguments for @1 must be integral types or NUMERIC/DECIMAL without scale",
      "335544946": "First argument for @1 must be integral type or floating point type",
      "335544947": "Human readable UUID argument for @1 must be of string type",
      "335544948": "Human readable UUID argument for @2 must be of exact length @1",
      "335544949": 'Human readable UUID argument for @3 must have "-" at position @2 instead of "@1"',
      "335544950": 'Human readable UUID argument for @3 must have hex digit at position @2 instead of "@1"',
      "335544951": "Only HOUR, MINUTE, SECOND and MILLISECOND can be added to TIME values in @1",
      "335544952": "Invalid data type in addition of part to DATE/TIME/TIMESTAMP in @1",
      "335544953": "Invalid part @1 to be added to a DATE/TIME/TIMESTAMP value in @2",
      "335544954": "Expected DATE/TIME/TIMESTAMP type in evlDateAdd() result",
      "335544955": "Expected DATE/TIME/TIMESTAMP type as first and second argument to @1",
      "335544956": "The result of TIME-<value> in @1 cannot be expressed in YEAR, MONTH, DAY or WEEK",
      "335544957": "The result of TIME-TIMESTAMP or TIMESTAMP-TIME in @1 cannot be expressed in HOUR, MINUTE, SECOND or MILLISECOND",
      "335544958": "The result of DATE-TIME or TIME-DATE in @1 cannot be expressed in HOUR, MINUTE, SECOND and MILLISECOND",
      "335544959": "Invalid part @1 to express the difference between two DATE/TIME/TIMESTAMP values in @2",
      "335544960": "Argument for @1 must be positive",
      "335544961": "Base for @1 must be positive",
      "335544962": "Argument #@1 for @2 must be zero or positive",
      "335544963": "Argument #@1 for @2 must be positive",
      "335544964": "Base for @1 cannot be zero if exponent is negative",
      "335544965": "Base for @1 cannot be negative if exponent is not an integral value",
      "335544966": "The numeric scale must be between -128 and 127 in @1",
      "335544967": "Argument for @1 must be zero or positive",
      "335544968": "Binary UUID argument for @1 must be of string type",
      "335544969": "Binary UUID argument for @2 must use @1 bytes",
      "335544970": "Missing required item @1 in service parameter block",
      "335544971": "@1 server is shutdown",
      "335544972": "Invalid connection string",
      "335544973": "Unrecognized events block",
      "335544974": "Could not start first worker thread - shutdown server",
      "335544975": "Timeout occurred while waiting for a secondary connection for event processing",
      "335544976": "Argument for @1 must be different than zero",
      "335544977": "Argument for @1 must be in the range [-1, 1]",
      "335544978": "Argument for @1 must be greater or equal than one",
      "335544979": "Argument for @1 must be in the range ]-1, 1[",
      "335544980": "Incorrect parameters provided to internal function @1",
      "335544981": "Floating point overflow in built-in function @1",
      "335544982": "Floating point overflow in result from UDF @1",
      "335544983": "Invalid floating point value returned by UDF @1",
      "335544984": "Shared memory area is probably already created by another engine instance in another Windows session",
      "335544985": "No free space found in temporary directories",
      "335544986": "Explicit transaction control is not allowed",
      "335544987": "Use of TRUSTED switches in spb_command_line is prohibited",
      "335544988": "PACKAGE @1",
      "335544989": "Cannot make field @1 of table @2 NOT NULL because there are NULLs present",
      "335544990": "Feature @1 is not supported anymore",
      "335544991": "VIEW @1",
      "335544992": "Can not access lock files directory @1",
      "335544993": "Fetch option @1 is invalid for a non-scrollable cursor",
      "335544994": "Error while parsing function @1's BLR",
      "335544995": "Cannot execute function @1 of the unimplemented package @2",
      "335544996": "Cannot execute procedure @1 of the unimplemented package @2",
      "335544997": "External function @1 not returned by the external engine plugin @2",
      "335544998": "External procedure @1 not returned by the external engine plugin @2",
      "335544999": "External trigger @1 not returned by the external engine plugin @2",
      "335545000": "Incompatible plugin version @1 for external engine @2",
      "335545001": "External engine @1 not found",
      "335545002": "Attachment is in use",
      "335545003": "Transaction is in use",
      "335545004": "Error loading plugin @1",
      "335545005": "Loadable module @1 not found",
      "335545006": "Standard plugin entrypoint does not exist in module @1",
      "335545007": "Module @1 exists but can not be loaded",
      "335545008": "Module @1 does not contain plugin @2 type @3",
      "335545009": "Invalid usage of context namespace DDL_TRIGGER",
      "335545010": "Value is NULL but isNull parameter was not informed",
      "335545011": "Type @1 is incompatible with BLOB",
      "335545012": "Invalid date",
      "335545013": "Invalid time",
      "335545014": "Invalid timestamp",
      "335545015": "Invalid index @1 in function @2",
      "335545016": "@1",
      "335545017": "Asynchronous call is already running for this attachment",
      "335545018": "Function @1 is private to package @2",
      "335545019": "Procedure @1 is private to package @2",
      "335545020": "Request can't access new records in relation @1 and should be recompiled",
      "335545021": "Invalid events id (handle)",
      "335545022": "Cannot copy statement @1",
      "335545023": "Invalid usage of boolean expression",
      "335545024": "Arguments for @1 cannot both be zero",
      "335545025": "Missing service ID in spb",
      "335545026": "External BLR message mismatch: invalid null descriptor at field @1",
      "335545027": "External BLR message mismatch: length = @1, expected @2",
      "335545028": "Subscript @1 out of bounds [@2, @3]",
      "335545029": "Install incomplete. To complete security database initialization please CREATE USER. For details read doc/README.security_database.txt.",
      "335545030": "@1 operation is not allowed for system table @2",
      "335545031": "Libtommath error code @1 in function @2",
      "335545032": "Unsupported BLR version (expected between @1 and @2, encountered @3)",
      "335545033": "Expected length @1, actual @2",
      "335545034": "Wrong info requested in isc_svc_query() for anonymous service",
      "335545035": "No isc_info_svc_stdin in user request, but service thread requested stdin data",
      "335545036": "Start request for anonymous service is impossible",
      "335545037": "All services except for getting server log require switches",
      "335545038": "Size of stdin data is more than was requested from client",
      "335545039": "Crypt plugin @1 failed to load",
      "335545040": "Length of crypt plugin name should not exceed @1 bytes",
      "335545041": "Crypt failed - already crypting database",
      "335545042": "Crypt failed - database is already in requested state",
      "335545043": "Missing crypt plugin, but page appears encrypted",
      "335545044": "No providers loaded",
      "335545045": "NULL data with non-zero SPB length",
      "335545046": "Maximum (@1) number of arguments exceeded for function @2",
      "335545047": "External BLR message mismatch: names count = @1, blr count = @2",
      "335545048": "External BLR message mismatch: name @1 not found",
      "335545049": "Invalid resultset interface",
      "335545050": "Message length passed from user application does not match set of columns",
      "335545051": "Resultset is missing output format information",
      "335545052": "Message metadata not ready - item @1 is not finished",
      "335545053": "Missing configuration file: @1",
      "335545054": "@1: illegal line <@2>",
      "335545055": "Invalid include operator in @1 for <@2>",
      "335545056": "Include depth too big",
      "335545057": "File to include not found",
      "335545058": "Only the owner can change the ownership",
      "335545059": "Undefined variable number",
      "335545060": "Missing security context for @1",
      "335545061": "Missing segment @1 in multisegment connect block parameter",
      "335545062": "Different logins in connect and attach packets - client library error",
      "335545063": "Exceeded exchange limit during authentication handshake",
      "335545064": "Incompatible wire encryption levels requested on client and server",
      "335545065": "Client attempted to attach unencrypted but wire encryption is required",
      "335545066": "Client attempted to start wire encryption using unknown key @1",
      "335545067": "Client attempted to start wire encryption using unsupported plugin @1",
      "335545068": "Error getting security database name from configuration file",
      "335545069": "Client authentication plugin is missing required data from server",
      "335545070": "Client authentication plugin expected @2 bytes of @3 from server, got @1",
      "335545071": "Attempt to get information about an unprepared dynamic SQL statement.",
      "335545072": "Problematic key value is @1",
      "335545073": "Cannot select virtual table @1 for update WITH LOCK",
      "335545074": "Cannot select system table @1 for update WITH LOCK",
      "335545075": "Cannot select temporary table @1 for update WITH LOCK",
      "335545076": "System @1 @2 cannot be modified",
      "335545077": "Server misconfigured - contact administrator please",
      "335545078": "Deprecated backward compatibility ALTER ROLE ... SET/DROP AUTO ADMIN mapping may be used only for RDB$ADMIN role",
      "335545079": "Mapping @1 already exists",
      "335545080": "Mapping @1 does not exist",
      "335545081": "@1 failed when loading mapping cache",
      "335545082": "Invalid name <*> in authentication block",
      "335545083": "Multiple maps found for @1",
      "335545084": "Undefined mapping result - more than one different results found",
      "335545085": "Incompatible mode of attachment to damaged database",
      "335545086": "Attempt to set in database number of buffers which is out of acceptable range [@1:@2]",
      "335545087": "Attempt to temporarily set number of buffers less than @1",
      "335545088": "Global mapping is not available when database @1 is not present",
      "335545089": "Global mapping is not available when table RDB$MAP is not present in database @1",
      "335545090": "Your attachment has no trusted role",
      "335545091": "Role @1 is invalid or unavailable",
      "335545092": "Cursor @1 is not positioned in a valid record",
      "335545093": "Duplicated user attribute @1",
      "335545094": "There is no privilege for this operation",
      "335545095": "Using GRANT OPTION on @1 not allowed",
      "335545096": "Read conflicts with concurrent update",
      "335545097": "@1 failed when working with CREATE DATABASE grants",
      "335545098": "CREATE DATABASE grants check is not possible when database @1 is not present",
      "335545099": "CREATE DATABASE grants check is not possible when table RDB$DB_CREATORS is not present in database @1",
      "335545100": "Interface @3 version too old: expected @1, found @2",
      "335545101": "Parameter mismatch for function @1",
      "335545102": "Error during savepoint backout - transaction invalidated",
      "335545103": "Domain used in the PRIMARY KEY constraint of table @1 must be NOT NULL",
      "335545104": "CHARACTER SET @1 cannot be used as a attachment character set",
      "335545105": "Some database(s) were shutdown when trying to read mapping data",
      "335545106": "Error occurred during login, please check server firebird.log for details",
      "335545107": "Database already opened with engine instance, incompatible with current",
      "335545108": "Invalid crypt key @1",
      "335545109": "Page requires encryption but crypt plugin is missing",
      "335545110": "Maximum index depth (@1 levels) is reached",
      "335545111": "System privilege @1 does not exist",
      "335545112": "System privilege @1 is missing",
      "335545113": "Invalid or missing checksum of encrypted database",
      "335545114": "You must have SYSDBA rights at this server",
      "335545115": "Cannot open cursor for non-SELECT statement",
      "335545116": "If <window frame bound 1> specifies @1, then <window frame bound 2> shall not specify @2",
      "335545117": "RANGE based window with <expr> {PRECEDING | FOLLOWING} cannot have ORDER BY with more than one value",
      "335545118": "RANGE based window with <offset> PRECEDING/FOLLOWING must have a single ORDER BY key of numerical, date, time or timestamp types",
      "335545119": "Window RANGE/ROWS/GROUPS PRECEDING/FOLLOWING value must be of a numerical type",
      "335545120": "Invalid PRECEDING or FOLLOWING offset in window function: cannot be negative",
      "335545121": "Window @1 not found",
      "335545122": "Cannot use PARTITION BY clause while overriding the window @1",
      "335545123": "Cannot use ORDER BY clause while overriding the window @1 which already has an ORDER BY clause",
      "335545124": "Cannot override the window @1 because it has a frame clause. Tip: it can be used without parenthesis in OVER",
      "335545125": "Duplicate window definition for @1",
      "335545126": "SQL statement is too long. Maximum size is @1 bytes.",
      "335545127": "Config level timeout expired.",
      "335545128": "Attachment level timeout expired.",
      "335545129": "Statement level timeout expired.",
      "335545130": "Killed by database administrator.",
      "335545131": "Idle timeout expired.",
      "335545132": "Database is shutdown.",
      "335545133": "Engine is shutdown.",
      "335545134": "OVERRIDING clause can be used only when an identity column is present in the INSERT's field list for table/view @1",
      "335545135": "OVERRIDING SYSTEM VALUE can be used only for identity column defined as 'GENERATED ALWAYS' in INSERT for table/view @1",
      "335545136": "OVERRIDING USER VALUE can be used only for identity column defined as 'GENERATED BY DEFAULT' in INSERT for table/view @1",
      "335545137": "OVERRIDING clause should be used when an identity column defined as 'GENERATED ALWAYS' is present in the INSERT's field list for table table/view @1",
      "335545138": "DecFloat precision must be 16 or 34",
      "335545139": "Decimal float divide by zero.  The code attempted to divide a DECFLOAT value by zero.",
      "335545140": "Decimal float inexact result.  The result of an operation cannot be represented as a decimal fraction.",
      "335545141": "Decimal float invalid operation.  An indeterminant error occurred during an operation.",
      "335545142": "Decimal float overflow.  The exponent of a result is greater than the magnitude allowed.",
      "335545143": "Decimal float underflow.  The exponent of a result is less than the magnitude allowed.",
      "335545144": "Sub-function @1 has not been defined",
      "335545145": "Sub-procedure @1 has not been defined",
      "335545146": "Sub-function @1 has a signature mismatch with its forward declaration",
      "335545147": "Sub-procedure @1 has a signature mismatch with its forward declaration",
      "335545148": "Default values for parameters are not allowed in definition of the previously declared sub-function @1",
      "335545149": "Default values for parameters are not allowed in definition of the previously declared sub-procedure @1",
      "335545150": "Sub-function @1 was declared but not implemented",
      "335545151": "Sub-procedure @1 was declared but not implemented",
      "335545152": "Invalid HASH algorithm @1",
      "335545153": "Expression evaluation error for index @1 on table @2",
      "335545154": "Invalid decfloat trap state @1",
      "335545155": "Invalid decfloat rounding mode @1",
      "335545156": "Invalid part @1 to calculate the @1 of a DATE/TIMESTAMP",
      "335545157": "Expected DATE/TIMESTAMP value in @1",
      "335545158": "Precision must be from @1 to @2",
      "335545159": "Invalid batch handle",
      "335545160": "Bad international character in tag @1",
      "335545161": "Null data in parameters block with non-zero length",
      "335545162": "Items working with running service and getting generic server information should not be mixed in single info block",
      "335545163": "Unknown information item, code @1",
      "335545164": "Wrong version of blob parameters block @1, should be @2",
      "335545165": "User management plugin is missing or failed to load",
      "335545166": "Missing entrypoint @1 in ICU library",
      "335545167": "Could not find acceptable ICU library",
      "335545168": "Name @1 not found in system MetadataBuilder",
      "335545169": "Parse to tokens error",
      "335545170": "Error opening international conversion descriptor from @1 to @2",
      "335545171": "Message @1 is out of range, only @2 messages in batch",
      "335545172": "Detailed error info for message @1 is missing in batch",
      "335545173": "Compression stream init error @1",
      "335545174": "Decompression stream init error @1",
      "335545175": "Segment size (@1) should not exceed 65535 (64K - 1) when using segmented blob",
      "335545176": "Invalid blob policy in the batch for @1() call",
      "335545177": "Can't change default BPB after adding any data to batch",
      "335545178": "Unexpected info buffer structure querying for server batch parameters",
      "335545179": "Duplicated segment @1 in multisegment connect block parameter",
      "335545180": "Plugin not supported by network protocol",
      "335545181": "Error parsing message format",
      "335545182": "Wrong version of batch parameters block @1, should be @2",
      "335545183": "Message size (@1) in batch exceeds internal buffer size (@2)",
      "335545184": "Batch already opened for this statement",
      "335545185": "Invalid type of statement used in batch",
      "335545186": "Statement used in batch must have parameters",
      "335545187": "There are no blobs in associated with batch statement",
      "335545188": "AppendBlobData() is used to append data to last blob but no such blob was added to the batch",
      "335545189": "Portions of data, passed as blob stream, should have size multiple to the alignment required for blobs",
      "335545190": "Repeated blob id @1 in registerBlob()",
      "335545191": "Blob buffer format error",
      "335545192": "Unusable (too small) data remained in @1 buffer",
      "335545193": "Blob continuation should not contain BPB",
      "335545194": "Size of BPB (@1) greater than remaining data (@2)",
      "335545195": "Size of segment (@1) greater than current BLOB data (@2)",
      "335545196": "Size of segment (@1) greater than available data (@2)",
      "335545197": "Unknown blob ID @1 in the batch message",
      "335545198": "Internal buffer overflow - batch too big",
      "335545199": "Numeric literal too long",
      "335545200": "Error using events in mapping shared memory: @1",
      "335545201": "Global mapping memory overflow",
      "335545202": "Header page overflow - too many clumplets on it",
      "335545203": "No matching client/server authentication plugins configured for execute statement in embedded datasource",
      "335545204": "Missing database encryption key for your attachment",
      "335545205": "Key holder plugin @1 failed to load",
      "335545206": "Cannot reset user session",
      "335545207": "There are open transactions (@1 active)",
      "335545208": "Session was reset with warning(s)",
      "335545209": "Transaction is rolled back due to session reset, all changes are lost",
      "335545210": "Plugin @1:",
      "335545211": "PARAMETER @1",
      "335545212": "Starting page number for file @1 must be @2 or greater",
      "335545213": "Invalid time zone offset: @1 - must use format +/-hours:minutes and be between -14:00 and +14:00",
      "335545214": "Invalid time zone region: @1",
      "335545215": "Invalid time zone ID: @1",
      "335545216": "Wrong base64 text length @1, should be multiple of 4",
      "335545217": "Invalid first parameter datatype - need string or blob",
      "335545218": "Error registering @1 - probably bad tomcrypt library",
      "335545219": "Unknown crypt algorithm @1 in USING clause",
      "335545220": "Should specify mode parameter for symmetric cipher",
      "335545221": "Unknown symmetric crypt mode specified",
      "335545222": "Mode parameter makes no sense for chosen cipher",
      "335545223": "Should specify initialization vector (IV) for chosen cipher and/or mode",
      "335545224": "Initialization vector (IV) makes no sense for chosen cipher and/or mode",
      "335545225": "Invalid counter endianess @1",
      "335545226": "Counter endianess parameter is not used in mode @1",
      "335545227": "Too big counter value @1, maximum @2 can be used",
      "335545228": "Counter length/value parameter is not used with @1 @2",
      "335545229": "Invalid initialization vector (IV) length @1, need @2",
      "335545230": "TomCrypt library error: @1",
      "335545231": "Starting PRNG yarrow",
      "335545232": "Setting up PRNG yarrow",
      "335545233": "Initializing @1 mode",
      "335545234": "Encrypting in @1 mode",
      "335545235": "Decrypting in @1 mode",
      "335545236": "Initializing cipher @1",
      "335545237": "Encrypting using cipher @1",
      "335545238": "Decrypting using cipher @1",
      "335545239": "Setting initialization vector (IV) for @1",
      "335545240": "Invalid initialization vector (IV) length @1, need  8 or 12",
      "335545241": "Encoding @1",
      "335545242": "Decoding @1",
      "335545243": "Importing RSA key",
      "335545244": "Invalid OAEP packet",
      "335545245": "Unknown hash algorithm @1",
      "335545246": "Making RSA key",
      "335545247": "Exporting @1 RSA key",
      "335545248": "RSA-signing data",
      "335545249": "Verifying RSA-signed data",
      "335545250": "Invalid key length @1, need 16 or 32",
      "335545251": "Invalid replicator handle",
      "335545252": "Transaction's base snapshot number does not exist",
      "335545253": "Input parameter '@1' is not used in SQL query text",
      "335545254": "Effective user is @1",
      "335545255": "Invalid time zone bind mode @1",
      "335545256": "Invalid decfloat bind mode @1",
      "335545257": "Invalid hex text length @1, should be multiple of 2",
      "335545258": "Invalid hex digit @1 at position @2",
      "335545259": 'Error processing isc_dpb_set_bind clumplet "@1"',
      "335545260": "The following statement failed: @1",
      "335545261": "Can not convert @1 to @2",
      "335545262": "Cannot update old BLOB",
      "335545263": "Cannot read from new BLOB",
      "335545264": "No permission for CREATE @1 operation",
      "335545265": "SUSPEND could not be used without RETURNS clause in PROCEDURE or EXECUTE BLOCK",
      "335545266": "String truncated warning due to the following reason",
      "335545267": "Monitoring data does not fit into the field",
      "335545268": "Engine data does not fit into return value of system function",
      "335545269": "Multiple source records cannot match the same target during MERGE",
      "335545270": "RDB$PAGES written by non-system transaction, DB appears to be damaged",
      "335545271": "Replication error",
      "335545272": "Reset of user session failed. Connection is shut down.",
      "335545273": "File size is less than expected",
      "335545274": "Invalid key length @1, need >@2",
      "335545275": "Invalid information arguments",
      "335545276": "Empty or NULL parameter @1 is not accepted",
      "335545277": "Undefined local table number @1",
      "335545278": "Invalid text <@1> after quoted string",
      "335545279": "Missing terminating quote <@1> in the end of quoted string",
      "335545280": "@1: inconsistent shared memory type/version; found @2, expected @3",
      "335545281": "@1-bit engine can't open database already opened by @2-bit engine",
      "335545282": "Procedures cannot specify access type other than NATURAL in the plan",
      "335545283": "Invalid RDB$BLOB_UTIL handle",
      "335545284": "Invalid temporary BLOB ID",
      "335545285": "ODS upgrade failed while adding new system %s",
      "335545286": "Wrong parallel workers value @1, valid range are from 1 to @2",
      "335545287": "Definition of index expression is not found for index @1",
      "335545288": "Definition of index condition is not found for index @1",
      "335545289": "Variable @1 is not initialized",
      "335545290": "Parameter @1 does not exist",
      "335545291": "Parameter @1 has no default value and was not specified or was specified with DEFAULT",
      "335545292": "Parameter @1 has multiple assignments",
      "335545293": 'Cannot recognize "@1" part of date format',
      "335545294": 'Cannot find closing " for raw text in date format',
      "335545295": "It is not possible to use this data type for date formatting",
      "335545296": 'Cannot use "@1" format with current date type',
      "335545297": "Value for @1 pattern is out of range [@2, @3]",
      "335545298": "@1 is not MONTH",
      "335545299": "@1 is incorrect period for 12H, it should be A.M. or P.M.",
      "335545300": 'All data has been read, but format pattern wants more. Unfilled patterns: "@1"',
      "335545301": 'There is a trailing part of input string that does not fit into FORMAT: "@1"',
      "335545302": "@1 can't be used without @2",
      "335545303": "@1 can't be used without @2 and vice versa",
      "335545304": "@1 incompatible with @2",
      "335545305": "Can use only one of these patterns @1",
      "335545306": "Cannot use the same pattern twice: @1",
      "335545307": "Invalid GEN_UUID version (@1). Must be 4 or 7",
      "335545308": "Unable to run sweep",
      "335545309": "Another instance of sweep is already running",
      "335545310": "Database in read only state",
      "335545311": "Attachment has no cleanup flag set",
      "335545312": "Invalid time zone region or displacement: @1",
      "335545313": "Arguments for range-based FOR must be exact numeric types",
      "335545314": "Range-based FOR BY argument must be positive",
      "335545315": 'Cannot find value in input string for "@1" pattern',
      "335545316": "Invalid name: @1",
      "335545317": "Invalid list of unqualified names: @1",
      "335545318": "User attachments are not allowed for the database being restored",
      "335545319": "Argument STEP must be different than zero for function @1",
      "335545320": "Arguments for @1 function must be exact numeric types",
      "335545321": "Argument for @1 must be in the range [0, 1]",
      "335545322": "Argument for @1 function must be numeric types",
      "335545323": "The PERCENTILE_DISC and PERENTILE_CONT functions support only one sort item in WITHIN GROUP",
      "335545324": "Argument for @1 function must be constant within each group",
      "335545325": "UPDATE will overwrite changes made by the trigger or by the another UPDATE in the same cursor",
      "335545326": "Plugin @1 can not be loaded - name should not contain directory separator and path component",
      "335545327": "The constant @1 is private",
      "335545328": "Use an alias to resolve the conflict",
      "335545329": "Error while parsing BLR value of the constant @1",
      "335545330": "Error while reading type of the constant with name @1",
      "335545331": "Constant @1 cannot be found",
      "335545332": "@1 is not supported to be a constant type",
      "335545333": "The constant @1 is not defined",
      "335545334": "CONSTANT @1",
      "335545335": "Table @1 is private to package @2",
      "335545336": "Invalid position to read/write in a temporary file (position: @1, size: @2)",
      "335545337": "Aggregate function @1 cannot be used in non-aggregate context",
      "335545338": "Aggregate function input parameters may be referenced only in ON ACCUMULATE DO",
      "335545339": "EXIT is not allowed in ON GROUP DO section of aggregate function",
      "335545340": "RETURN is not allowed in ON START DO, ON ACCUMULATE DO or ON FINISH DO sections of aggregate function; use EXIT instead",
      "335545341": "Number of arguments of hypothetical-set aggregate function @1 must match number of sort items in WITHIN GROUP clause",
      "335545342": "Statement format outdated, need to be reprepared",
      "335545343": "Running under user savepoint @1, DDL prohibited",
      "335545344": 'Tablespace file "@1" already exists',
      "335545345": "TABLESPACE @1",
      "335545346": 'Tablespace file "@1" does not exist',
      "335545347": 'Tablespace file "@1" is already used by tablespace @2',
      "335740929": "Data base file name (@1) already given",
      "335740930": "Invalid switch @1",
      "335740931": "Gfix version @1",
      "335740932": "Incompatible switch combination",
      "335740933": "Replay log pathname required",
      "335740934": "Number of page buffers for cache required",
      "335740935": "Numeric value required",
      "335740936": "Positive numeric value required",
      "335740937": "Number of transactions per sweep required",
      "335740938": 'Transaction number or "all" required',
      "335740939": '"sync" or "async" required',
      "335740940": '"full" or "reserve" required',
      "335740941": "User name required",
      "335740942": "Password required",
      "335740943": "Subsystem name",
      "335740944": '"wal" required',
      "335740945": "Number of seconds required",
      "335740946": "Numeric value between 0 and 32767 inclusive required",
      "335740947": "Must specify type of shutdown",
      "335740948": "Please retry, specifying an option",
      "335740949": "Plausible options are:",
      "335740950": "\\n    Options can be abbreviated to the unparenthesized characters",
      "335740951": "Please retry, giving a database name",
      "335740952": "Summary of validation errors",
      "335740953": "   -ac(tivate_shadow)   activate shadow file for database usage",
      "335740954": "   -at(tach)            shutdown new database attachments",
      "335740955": "	-begin_log	begin logging for replay utility",
      "335740956": "   -b(uffers)           set page buffers <n>",
      "335740957": "   -co(mmit)            commit transaction <tr / all>",
      "335740958": "   -ca(che)             shutdown cache manager",
      "335740959": "	-disable	disable WAL",
      "335740960": "   -fu(ll)              validate record fragments (-v)",
      "335740961": "   -fo(rce_shutdown)    force database shutdown",
      "335740962": "   -h(ousekeeping)      set sweep interval <n>",
      "335740963": "   -i(gnore)            ignore checksum errors",
      "335740964": "   -k(ill_shadow)       kill all unavailable shadow files",
      "335740965": "   -l(ist)              show limbo transactions",
      "335740966": "   -me(nd)              prepare corrupt database for backup",
      "335740967": "   -n(o_update)         read-only validation (-v)",
      "335740968": "   -o(nline)            database online <single / multi / normal>",
      "335740969": "   -pr(ompt)            prompt for commit/rollback (-l)",
      "335740970": "   -pa(ssword)          default password",
      "335740971": "	-quit_log	quit logging for replay utility",
      "335740972": "   -r(ollback)          rollback transaction <tr / all>",
      "335740973": "   -sw(eep)             force garbage collection",
      "335740974": "   -sh(utdown)          shutdown <full / single / multi>",
      "335740975": "   -tw(o_phase)         perform automated two-phase recovery",
      "335740976": "   -tra(nsaction)       shutdown transaction startup",
      "335740977": "   -u(se)               use full or reserve space for versions",
      "335740978": "   -user                default user name",
      "335740979": "   -v(alidate)          validate database structure",
      "335740980": "   -w(rite)             write synchronously or asynchronously",
      "335740981": "   -x                   set debug on",
      "335740982": "   -z                   print software version number",
      "335740983": "\\n	Number of record level errors	: @1",
      "335740984": "	Number of Blob page errors	: @1",
      "335740985": "	Number of data page errors	: @1",
      "335740986": "	Number of index page errors	: @1",
      "335740987": "	Number of pointer page errors	: @1",
      "335740988": "	Number of transaction page errors	: @1",
      "335740989": "	Number of database page errors	: @1",
      "335740990": "Bad block type",
      "335740991": "Internal block exceeds maximum size",
      "335740992": "Corrupt pool",
      "335740993": "Virtual memory exhausted",
      "335740994": "Bad pool id",
      "335740995": "Transaction state @1 not in valid range.",
      "335740996": "ATTACH_DATABASE: attempted attach of @1,",
      "335740997": " failed",
      "335740998": " succeeded",
      "335740999": "Transaction @1 is in limbo.",
      "335741000": "More limbo transactions than fit.  Try again",
      "335741001": "Unrecognized info item @1",
      "335741002": "A commit of transaction @1 will violate two-phase commit.",
      "335741003": "A rollback of transaction @1 is needed to preserve two-phase commit.",
      "335741004": "Transaction @1 has already been partially committed.",
      "335741005": "A rollback of this transaction will violate two-phase commit.",
      "335741006": "Transaction @1 has been partially committed.",
      "335741007": "A commit is necessary to preserve the two-phase commit.",
      "335741008": "Insufficient information is available to determine",
      "335741009": "A proper action for transaction @1.",
      "335741010": "Transaction @1: All subtransactions have been prepared.",
      "335741011": "Either commit or rollback is possible.",
      "335741012": "Unexpected end of input",
      "335741013": "Commit, rollback, or neither (c, r, or n)?",
      "335741014": "Could not reattach to database for transaction @1.",
      "335741015": "Original path: @1",
      "335741016": "Enter a valid path:",
      "335741017": "Attach unsuccessful.",
      "335741018": "Failed to reconnect to a transaction in database @1",
      "335741019": "Transaction @1:",
      "335741020": "  Multidatabase transaction:",
      "335741021": "    Host Site: @1",
      "335741022": "    Transaction @1",
      "335741023": "Has been prepared.",
      "335741024": "Has been committed.",
      "335741025": "Has been rolled back.",
      "335741026": "Is not available.",
      "335741027": "Is not found, assumed not prepared.",
      "335741028": "Is not found, assumed to be committed.",
      "335741029": "        Remote Site: @1",
      "335741030": "        Database Path: @1",
      "335741031": "  Automated recovery would commit this transaction.",
      "335741032": "  Automated recovery would rollback this transaction.",
      "335741033": "Warning: Multidatabase transaction is in inconsistent state for recovery.",
      "335741034": "Transaction @1 was committed, but prior ones were rolled back.",
      "335741035": "Transaction @1 was rolled back, but prior ones were committed.",
      "335741036": "Transaction description item unknown",
      "335741037": "   -mo(de)              read_only or read_write database",
      "335741038": '"read_only" or "read_write" required',
      "335741039": "   -sq(l_dialect)       set database dialect n",
      "335741040": "Database SQL dialect must be one of '@1'",
      "335741041": "Dialect number required",
      "335741042": "Positive or zero numeric value required",
      "335741043": "   -tru(sted)           use trusted authentication",
      "335741044": "Could not open password file @1, errno @2",
      "335741045": "Could not read password file @1, errno @2",
      "335741046": "Empty password file @1",
      "335741047": "   -fe(tch_password)    fetch password from file",
      "335741048": "Usage: gfix [options] <database>",
      "335741049": "   -nol(inger)          close database ignoring linger setting for it",
      "335741050": "	Number of inventory page errors	: @1",
      "335741051": "	Number of record level warnings	: @1",
      "335741052": "	Number of blob page warnings	: @1",
      "335741053": "	Number of data page warnings	: @1",
      "335741054": "	Number of index page warnings	: @1",
      "335741055": "	Number of pointer page warnings	: @1",
      "335741056": "	Number of transaction page warnings	: @1",
      "335741057": "	Number of database page warnings	: @1",
      "335741058": "	Number of inventory page warnings	: @1",
      "335741059": "   -icu                 fix database to be usable with present ICU version",
      "335741060": "   -role                set SQL role name",
      "335741061": "SQL role name required",
      "335741062": "   -repl(ica)           replica mode <none / read_only / read_write>",
      "335741063": "Replica mode (none / read_only / read_write) required",
      "335741064": "   -par(allel)          parallel workers <n> (-sweep, -icu)",
      "335741065": "   -up(grade)           upgrade database ODS",
      "336003074": "Cannot SELECT RDB$DB_KEY from a stored procedure.",
      "336003075": "Precision 10 to 18 changed from DOUBLE PRECISION in SQL dialect 1 to 64-bit scaled integer in SQL dialect 3",
      "336003076": "Use of @1 expression that returns different results in dialect 1 and dialect 3",
      "336003077": "Database SQL dialect @1 does not support reference to @2 datatype",
      "336003079": "DB dialect @1 and client dialect @2 conflict with respect to numeric precision @3.",
      "336003080": "WARNING: Numeric literal @1 is interpreted as a floating-point",
      "336003081": "Value in SQL dialect 1, but as an exact numeric value in SQL dialect 3.",
      "336003082": "WARNING: NUMERIC and DECIMAL fields with precision 10 or greater are stored",
      "336003083": "As approximate floating-point values in SQL dialect 1, but as 64-bit",
      "336003084": "Integers in SQL dialect 3.",
      "336003085": "Ambiguous field name between @1 and @2",
      "336003086": "External function should have return position between 1 and @1",
      "336003087": "Label @1 @2 in the current scope",
      "336003088": "Datatypes @1are not comparable in expression @2",
      "336003089": "Empty cursor name is not allowed",
      "336003090": "Statement already has a cursor @1 assigned",
      "336003091": "Cursor @1 is not found in the current context",
      "336003092": "Cursor @1 already exists in the current context",
      "336003093": "Relation @1 is ambiguous in cursor @2",
      "336003094": "Relation @1 is not found in cursor @2",
      "336003095": "Cursor is not open",
      "336003096": "Data type @1 is not supported for EXTERNAL TABLES. Relation @2, field @3",
      "336003097": "Feature not supported on ODS version older than @1.@2",
      "336003098": "Primary key required on table @1",
      "336003099": "UPDATE OR INSERT field list does not match primary key of table @1",
      "336003100": "UPDATE OR INSERT field list does not match MATCHING clause",
      "336003101": "UPDATE OR INSERT without MATCHING could not be used with views based on more than one table",
      "336003102": "Incompatible trigger type",
      "336003103": "Database trigger type can't be changed",
      "336003104": "To be used with RDB$RECORD_VERSION, @1 must be a table or a view of single table",
      "336003105": "SQLDA version expected between @1 and @2, found @3",
      "336003106": "At SQLVAR index @1",
      "336003107": "Empty pointer to NULL indicator variable",
      "336003108": "Empty pointer to data",
      "336003109": "No SQLDA for input values provided",
      "336003110": "No SQLDA for output values provided",
      "336003111": "Wrong number of parameters (expected @1, got @2)",
      "336003112": "Invalid DROP SQL SECURITY clause",
      "336003113": "UPDATE OR INSERT value for field @1, part of the implicit or explicit MATCHING clause, cannot be DEFAULT",
      "336003114": "LOCAL TEMPORARY TABLE @1 cannot be referenced in @2",
      "336003115": "USING statement must contain at least one clause",
      "336003116": "Named and positional parameters cannot be mixed",
      "336003117": "Cannot determine the data type of parameter @1",
      "336003118": "Named parameter @1 cannot be used more than once as CALL output argument or also as input",
      "336068609": "ODS version not supported by DYN",
      "336068610": "Unsupported DYN verb",
      "336068611": "STORE RDB$FIELD_DIMENSIONS failed",
      "336068612": "Unsupported DYN verb",
      "336068613": "@1",
      "336068614": "Unsupported DYN verb",
      "336068615": "DEFINE BLOB FILTER failed",
      "336068616": "DEFINE GENERATOR failed",
      "336068617": "DEFINE GENERATOR unexpected DYN verb",
      "336068618": "DEFINE FUNCTION failed",
      "336068619": "Unsupported DYN verb",
      "336068620": "DEFINE FUNCTION ARGUMENT failed",
      "336068621": "STORE RDB$FIELDS failed",
      "336068622": "No table specified for index",
      "336068623": "STORE RDB$INDEX_SEGMENTS failed",
      "336068624": "Unsupported DYN verb",
      "336068625": "PRIMARY KEY column lookup failed",
      "336068626": "Could not find UNIQUE or PRIMARY KEY constraint in table @1 with specified columns",
      "336068627": "PRIMARY KEY lookup failed",
      "336068628": "Could not find PRIMARY KEY index in specified table @1",
      "336068629": "STORE RDB$INDICES failed",
      "336068630": "STORE RDB$FIELDS failed",
      "336068631": "STORE RDB$RELATION_FIELDS failed",
      "336068632": "STORE RDB$RELATIONS failed",
      "336068633": "STORE RDB$USER_PRIVILEGES failed defining a table",
      "336068634": "Unsupported DYN verb",
      "336068635": "STORE RDB$RELATIONS failed",
      "336068636": "STORE RDB$FIELDS failed",
      "336068637": "STORE RDB$RELATION_FIELDS failed",
      "336068638": "Unsupported DYN verb",
      "336068639": "DEFINE TRIGGER failed",
      "336068640": "Unsupported DYN verb",
      "336068641": "DEFINE TRIGGER MESSAGE failed",
      "336068642": "STORE RDB$VIEW_RELATIONS failed",
      "336068643": "ERASE RDB$FIELDS failed",
      "336068644": "ERASE BLOB FILTER failed",
      "336068645": "BLOB Filter @1 not found",
      "336068646": "Unsupported DYN verb",
      "336068647": "ERASE RDB$FUNCTION_ARGUMENTS failed",
      "336068648": "ERASE RDB$FUNCTIONS failed",
      "336068649": "Function @1 not found",
      "336068650": "Unsupported DYN verb",
      "336068651": "Domain @1 is used in table @2 (local name @3) and cannot be dropped",
      "336068652": "ERASE RDB$FIELDS failed",
      "336068653": "ERASE RDB$FIELDS failed",
      "336068654": "Column not found",
      "336068655": "ERASE RDB$INDICES failed",
      "336068656": "Index not found",
      "336068657": "ERASE RDB$INDEX_SEGMENTS failed",
      "336068658": "No segments found for index",
      "336068659": "No table specified in ERASE RFR",
      "336068660": "Column @1 from table @2 is referenced in view @3",
      "336068661": "ERASE RDB$RELATION_FIELDS failed",
      "336068662": "View @1 not found",
      "336068663": "Column not found for table",
      "336068664": "ERASE RDB$INDEX_SEGMENTS failed",
      "336068665": "ERASE RDB$INDICES failed",
      "336068666": "ERASE RDB$RELATION_FIELDS failed",
      "336068667": "ERASE RDB$VIEW_RELATIONS failed",
      "336068668": "ERASE RDB$RELATIONS failed",
      "336068669": "Table not found",
      "336068670": "ERASE RDB$USER_PRIVILEGES failed",
      "336068671": "ERASE RDB$FILES failed",
      "336068672": "Unsupported DYN verb",
      "336068673": "ERASE RDB$TRIGGER_MESSAGES failed",
      "336068674": "ERASE RDB$TRIGGERS failed",
      "336068675": "Trigger not found",
      "336068676": "MODIFY RDB$VIEW_RELATIONS failed",
      "336068677": "Unsupported DYN verb",
      "336068678": "TRIGGER NAME expected",
      "336068679": "ERASE TRIGGER MESSAGE failed",
      "336068680": "Trigger Message not found",
      "336068681": "Unsupported DYN verb",
      "336068682": "ERASE RDB$SECURITY_CLASSES failed",
      "336068683": "Security class not found",
      "336068684": "Unsupported DYN verb",
      "336068685": "SELECT RDB$USER_PRIVILEGES failed in grant",
      "336068686": "SELECT RDB$USER_PRIVILEGES failed in grant",
      "336068687": "STORE RDB$USER_PRIVILEGES failed in grant",
      "336068688": "Specified domain or source column does not exist",
      "336068689": "Generation of column name failed",
      "336068690": "Generation of index name failed",
      "336068691": "Generation of trigger name failed",
      "336068692": "MODIFY DATABASE failed",
      "336068693": "MODIFY RDB$CHARACTER_SETS failed",
      "336068694": "MODIFY RDB$COLLATIONS failed",
      "336068695": "MODIFY RDB$FIELDS failed",
      "336068696": "MODIFY RDB$BLOB_FILTERS failed",
      "336068697": "Domain not found",
      "336068698": "Unsupported DYN verb",
      "336068699": "MODIFY RDB$INDICES failed",
      "336068700": "MODIFY RDB$FUNCTIONS failed",
      "336068701": "Index column not found",
      "336068702": "MODIFY RDB$GENERATORS failed",
      "336068703": "MODIFY RDB$RELATION_FIELDS failed",
      "336068704": "Local column @1 not found",
      "336068705": "Add EXTERNAL FILE not allowed",
      "336068706": "Drop EXTERNAL FILE not allowed",
      "336068707": "MODIFY RDB$RELATIONS failed",
      "336068708": "MODIFY RDB$PROCEDURE_PARAMETERS failed",
      "336068709": "Table column not found",
      "336068710": "MODIFY TRIGGER failed",
      "336068711": "TRIGGER NAME expected",
      "336068712": "Unsupported DYN verb",
      "336068713": "MODIFY TRIGGER MESSAGE failed",
      "336068714": "Create metadata BLOB failed",
      "336068715": "Write metadata BLOB failed",
      "336068716": "Close metadata BLOB failed",
      "336068717": "Triggers created automatically cannot be modified",
      "336068718": "Unsupported DYN verb",
      "336068719": "ERASE RDB$USER_PRIVILEGES failed in revoke(1)",
      "336068720": "Access to RDB$USER_PRIVILEGES failed in revoke(2)",
      "336068721": "ERASE RDB$USER_PRIVILEGES failed in revoke (3)",
      "336068722": "Access to RDB$USER_PRIVILEGES failed in revoke (4)",
      "336068723": "CREATE VIEW failed",
      "336068724": " attempt to index BLOB column in INDEX @1",
      "336068725": " attempt to index array column in index @1",
      "336068726": "Key size too big for index @1",
      "336068727": "No keys for index @1",
      "336068728": "Unknown columns in index @1",
      "336068729": "STORE RDB$RELATION_CONSTRAINTS failed",
      "336068730": "STORE RDB$CHECK_CONSTRAINTS failed",
      "336068731": "Column: @1 not defined as NOT NULL - cannot be used in PRIMARY KEY constraint definition",
      "336068732": "A column name is repeated in the definition of constraint: @1",
      "336068733": "Integrity Constraint lookup failed",
      "336068734": "Same set of columns cannot be used in more than one PRIMARY KEY and/or UNIQUE constraint definition",
      "336068735": "STORE RDB$REF_CONSTRAINTS failed",
      "336068736": "No table specified in delete_constraint",
      "336068737": "ERASE RDB$RELATION_CONSTRAINTS failed",
      "336068738": "CONSTRAINT @1 does not exist.",
      "336068739": "Generation of constraint name failed",
      "336068740": "Table @1 already exists",
      "336068741": "Number of referencing columns do not equal number of referenced columns",
      "336068742": "STORE RDB$PROCEDURES failed",
      "336068743": "Procedure @1 already exists",
      "336068744": "STORE RDB$PROCEDURE_PARAMETERS failed",
      "336068745": "Store into system table @1 failed",
      "336068746": "ERASE RDB$PROCEDURE_PARAMETERS failed",
      "336068747": "ERASE RDB$PROCEDURES failed",
      "336068748": "Procedure @1 not found",
      "336068749": "MODIFY RDB$PROCEDURES failed",
      "336068750": "DEFINE EXCEPTION failed",
      "336068751": "ERASE EXCEPTION failed",
      "336068752": "Exception not found",
      "336068753": "MODIFY EXCEPTION failed",
      "336068754": "Parameter @1 in procedure @2 not found",
      "336068755": "Trigger @1 not found",
      "336068756": "Only one data type change to the domain @1 allowed at a time",
      "336068757": "Only one data type change to the field @1 allowed at a time",
      "336068758": "STORE RDB$FILES failed",
      "336068759": "Character set @1 not found",
      "336068760": "Collation @1 not found",
      "336068761": "ERASE RDB$LOG_FILES failed",
      "336068762": "STORE RDB$LOG_FILES failed",
      "336068763": "Role @1 not found",
      "336068764": "Difference file lookup failed",
      "336068765": "DEFINE SHADOW failed",
      "336068766": "MODIFY RDB$ROLES failed",
      "336068767": "Name longer than database column size",
      "336068768": '"Only one constraint allowed for a domain"',
      "336068770": "Looking up column position failed",
      "336068771": "A node name is not permitted in a table with external file definition",
      "336068772": "Shadow lookup failed",
      "336068773": "Shadow @1 already exists",
      "336068774": "Cannot add file with the same name as the database or added files",
      "336068775": "No grant option for privilege @1 on column @2 of table/view @3",
      "336068776": "No grant option for privilege @1 on column @2 of base table/view @3",
      "336068777": "No grant option for privilege @1 on table/view @2 (for column @3)",
      "336068778": "No grant option for privilege @1 on base table/view @2 (for column @3)",
      "336068779": "No @1 privilege with grant option on table/view @2 (for column @3)",
      "336068780": "No @1 privilege with grant option on base table/view @2 (for column @3)",
      "336068781": "No grant option for privilege @1 on table/view @2",
      "336068782": "No @1 privilege with grant option on table/view @2",
      "336068783": "Table/view @1 does not exist",
      "336068784": "Column @1 does not exist in table/view @2",
      "336068785": "Can not alter a view",
      "336068786": "EXTERNAL FILE table not supported in this context",
      "336068787": "Attempt to index COMPUTED BY column in INDEX @1",
      "336068788": "Table Name lookup failed",
      "336068789": "Attempt to index a view",
      "336068790": "SELECT RDB$RELATIONS failed in grant",
      "336068791": "SELECT RDB$RELATION_FIELDS failed in grant",
      "336068792": "SELECT RDB$RELATIONS/RDB$OWNER_NAME failed in grant",
      "336068793": "SELECT RDB$USER_PRIVILEGES failed in grant",
      "336068794": "SELECT RDB$VIEW_RELATIONS/RDB$RELATION_FIELDS/... failed in grant",
      "336068795": "Column @1 from table @2 is referenced in index @3",
      "336068796": "SQL role @1 does not exist",
      "336068797": "User @1 has no grant admin option on SQL role @2",
      "336068798": "User @1 is not a member of SQL role @2",
      "336068799": "@1 is not the owner of SQL role @2",
      "336068800": "@1 is a SQL role and not a user",
      "336068801": "User name @1 could not be used for SQL role",
      "336068802": "SQL role @1 already exists",
      "336068803": "Keyword @1 can not be used as a SQL role name",
      "336068804": "SQL roles are not supported in on older versions of the database.  A backup and restore of the database is required.",
      "336068812": "Cannot rename domain @1 to @2.  A domain with that name already exists.",
      "336068813": "Cannot rename column @1 to @2.  A column with that name already exists in table @3.",
      "336068814": "Column @1 from table @2 is referenced in @3",
      "336068815": "Cannot change datatype for column @1.  Changing datatype is not supported for BLOB or ARRAY columns.",
      "336068816": "New size specified for column @1 must be at least @2 characters.",
      "336068817": "Cannot change datatype for @1.  Conversion from base type @2 to @3 is not supported.",
      "336068818": "Cannot change datatype for column @1 from a character type to a non-character type.",
      "336068819": "Unable to allocate memory from the operating system",
      "336068820": "Zero length identifiers are not allowed",
      "336068821": "ERASE RDB$GENERATORS failed",
      "336068822": "Sequence @1 not found",
      "336068823": "Difference file is not defined",
      "336068824": "Difference file is already defined",
      "336068825": "Database is already in the physical backup mode",
      "336068826": "Database is not in the physical backup mode",
      "336068827": "DEFINE COLLATION failed",
      "336068828": "CREATE COLLATION statement is not supported in older versions of the database.  A backup and restore is required.",
      "336068829": "Maximum number of collations per character set exceeded",
      "336068830": "Invalid collation attributes",
      "336068831": "Collation @1 not installed for character set @2",
      "336068832": "Cannot use the internal domain @1 as new type for field @2",
      "336068833": "Default value is not allowed for array type in field @1",
      "336068834": "Default value is not allowed for array type in domain @1",
      "336068835": "DYN_UTIL_is_array failed for domain @1",
      "336068836": "DYN_UTIL_copy_domain failed for domain @1",
      "336068837": "Local column @1 doesn't have a default",
      "336068838": "Local column @1 default belongs to domain @2",
      "336068839": "File name is invalid",
      "336068840": "@1 cannot reference @2",
      "336068841": "Local column @1 is computed, cannot set a default value",
      "336068842": "ERASE RDB$COLLATIONS failed",
      "336068843": "Collation @1 is used in table @2 (field name @3) and cannot be dropped",
      "336068844": "Collation @1 is used in domain @2 and cannot be dropped",
      "336068845": "Cannot delete system collation",
      "336068846": "Cannot delete default collation of CHARACTER SET @1",
      "336068847": "Domain @1 is used in procedure @2 (parameter name @3) and cannot be dropped",
      "336068848": "Field @1 cannot be used twice in index @2",
      "336068849": "Table @1 not found",
      "336068850": "Attempt to reference a view (@1) in a foreign key",
      "336068851": "Collation @1 is used in procedure @2 (parameter name @3) and cannot be dropped",
      "336068852": "New scale specified for column @1 must be at most @2.",
      "336068853": "New precision specified for column @1 must be at least @2.",
      "336068854": "@1 is not grantor of @2 on @3 to @4.",
      "336068855": "Warning: @1 on @2 is not granted to @3.",
      "336068856": "Feature '@1' is not supported in ODS @2.@3",
      "336068857": "Cannot add or remove COMPUTED from column @1",
      "336068858": "Password should not be empty string",
      "336068859": "Index @1 already exists",
      "336068860": "Only @1 or user with privilege USE_GRANTED_BY_CLAUSE can use GRANTED BY clause",
      "336068861": "Exception @1 already exists",
      "336068862": "Sequence @1 already exists",
      "336068863": "ERASE RDB$USER_PRIVILEGES failed in REVOKE ALL ON ALL",
      "336068864": "Package @1 not found",
      "336068865": "Schema @1 not found",
      "336068866": "Cannot ALTER or DROP system procedure @1",
      "336068867": "Cannot ALTER or DROP system trigger @1",
      "336068868": "Cannot ALTER or DROP system function @1",
      "336068869": "Invalid DDL statement for procedure @1",
      "336068870": "Invalid DDL statement for trigger @1",
      "336068871": "Function @1 has not been defined on the package body @2",
      "336068872": "Procedure @1 has not been defined on the package body @2",
      "336068873": "Function @1 has a signature mismatch on package body @2",
      "336068874": "Procedure @1 has a signature mismatch on package body @2",
      "336068875": "Default values for parameters are not allowed in the definition of a previously declared packaged procedure @1.@2",
      "336068876": "Function @1 already exists",
      "336068877": "Package body @1 already exists",
      "336068878": "Invalid DDL statement for function @1",
      "336068879": "Cannot alter new style function @1 with ALTER EXTERNAL FUNCTION. Use ALTER FUNCTION instead.",
      "336068880": "Cannot delete system generator @1",
      "336068881": "Identity column @1 of table @2 must be of exact number type with zero scale",
      "336068882": "Identity column @1 of table @2 cannot be changed to NULLable",
      "336068883": "Identity column @1 of table @2 cannot have default value",
      "336068884": "Domain @1 must be of exact number type with zero scale because it's used in an identity column",
      "336068885": "Generation of generator name failed",
      "336068886": "Parameter @1 in function @2 not found",
      "336068887": "Parameter @1 of routine @2 not found",
      "336068888": "Parameter @1 of routine @2 is ambiguous (found in both procedures and functions). Use a specifier keyword.",
      "336068889": "Collation @1 is used in function @2 (parameter name @3) and cannot be dropped",
      "336068890": "Domain @1 is used in function @2 (parameter name @3) and cannot be dropped",
      "336068891": "ALTER USER requires at least one clause to be specified",
      "336068892": "Cannot delete system SQL role @1",
      "336068893": "Column @1 is not an identity column",
      "336068894": "Duplicate @1 @2",
      "336068895": "System @1 @2 cannot be modified",
      "336068896": "INCREMENT BY 0 is an illegal option for sequence @1",
      "336068897": "Can't use @1 in FOREIGN KEY constraint",
      "336068898": "Default values for parameters are not allowed in the definition of a previously declared packaged function @1.@2",
      "336068899": "Password must be specified when creating user",
      "336068900": "Role @1 can not be granted to role @2",
      "336068901": "DROP SYSTEM PRIVILEGES should not be used in CREATE ROLE operator",
      "336068902": "Access to SYSTEM PRIVILEGES in ROLES denied to @1",
      "336068903": "Only @1, DB owner @2 or user with privilege USE_GRANTED_BY_CLAUSE can use GRANTED BY clause",
      "336068904": "INCREMENT BY 0 is an illegal option for identity column @1 of table @2",
      "336068905": "Concurrent ALTER DATABASE is not supported",
      "336068906": "Incompatible ALTER DATABASE clauses: '@1' and '@2'",
      "336068907": "No @1 privilege with grant option on DDL @2",
      "336068908": "No @1 privilege with grant option on object @2",
      "336068909": "Function @1 does not exist",
      "336068910": "Procedure @1 does not exist",
      "336068911": "Package @1 does not exist",
      "336068912": "Trigger @1 does not exist",
      "336068913": "View @1 does not exist",
      "336068914": "Table @1 does not exist",
      "336068915": "Exception @1 does not exist",
      "336068916": "Generator/Sequence @1 does not exist",
      "336068917": "Field @1 of table @2 does not exist",
      "336068918": "Trigger @1 already exists",
      "336068919": "Domain @1 already exists",
      "336068920": "Collation @1 already exists",
      "336068921": "Package @1 already exists",
      "336068922": "Index schema (@1) must match table schema (@2)",
      "336068923": "Trigger schema (@1) must match table schema (@2)",
      "336068924": "Schema @1 already exists",
      "336068925": "Cannot ALTER or DROP SYSTEM schema",
      "336068926": "Cannot DROP schema @1 because it has objects",
      "336068927": "Cannot CREATE/ALTER/DROP @1 in SYSTEM schema",
      "336068928": "Schema name @1 is reserved and cannot be created",
      "336068929": "Cannot infer schema name as there is no valid schema in the search path",
      "336068930": "Blob filter @1 already exists",
      "336068931": "Column @1 already exists in table @2",
      "336068932": "Constant @1 not found",
      "336068933": "Constant @1 already exists",
      "336068934": "The constant @1 must be initialized by a constant expression",
      "336068935": "Function @1 cannot change between aggregate and non-aggregate",
      "336068936": "Can't validate inactive index",
      "336068937": "Can't validate non-unique index",
      "336068938": "Index uniqueness already validated",
      "336068939": "Uniqueness validation of the index @1 failed",
      "336068940": "Tablespace @1 not found",
      "336068941": "Cannot set tablespace for @1",
      "336068942": "Cannot set tablespace for temporary index @1",
      "336068943": "Tablespace @1 already exists",
      "336068944": "Cannot ALTER or DROP system tablespace @1",
      "336330752": "Could not locate appropriate error message",
      "336330753": "Found unknown switch",
      "336330754": "Page size parameter missing",
      "336330755": "Page size specified (@1) greater than limit (32768 bytes)",
      "336330756": "Redirect location for output is not specified",
      "336330757": "Conflicting switches for backup/restore",
      "336330758": "Device type @1 not known",
      "336330759": "Protection is not there yet",
      "336330760": "Page size is allowed only on restore or create",
      "336330761": "Multiple sources or destinations specified",
      "336330762": "Requires both input and output filenames",
      "336330763": "Input and output have the same name.  Disallowed.",
      "336330764": 'Expected page size, encountered "@1"',
      "336330765": "REPLACE specified, but the first file @1 is a database",
      "336330766": "Database @1 already exists.  To replace it, use the -REP switch",
      "336330767": "Device type not specified",
      "336330768": "Cannot create APOLLO tape descriptor file @1",
      "336330769": "Cannot set APOLLO tape descriptor attribute for @1",
      "336330770": "Cannot create APOLLO cartridge descriptor file @1",
      "336330771": "Cannot close APOLLO tape descriptor file @1",
      "336330772": "Gds_$blob_info failed",
      "336330773": "Do not understand BLOB INFO item @1",
      "336330774": "Gds_$get_segment failed",
      "336330775": "Gds_$close_blob failed",
      "336330776": "Gds_$open_blob failed",
      "336330777": "Failed in put_blr_gen_id",
      "336330778": "Data type @1 not understood",
      "336330779": "Gds_$compile_request failed",
      "336330780": "Gds_$start_request failed",
      "336330781": "Gds_$receive failed",
      "336330782": "Gds_$release_request failed",
      "336330783": "Gds_$database_info failed",
      "336330784": "Expected database description record",
      "336330785": "Failed to create database @1",
      "336330786": "RESTORE: decompression length error",
      "336330787": "Cannot find table @1",
      "336330788": "Cannot find column for BLOB",
      "336330789": "Gds_$create_blob failed",
      "336330790": "Gds_$put_segment failed",
      "336330791": "Expected record length",
      "336330792": "Wrong length record, expected @1 encountered @2",
      "336330793": "Expected data attribute",
      "336330794": "Failed in store_blr_gen_id",
      "336330795": "Do not recognize record type @1",
      "336330796": "Expected backup version 1..10.  Found @1",
      "336330797": "Expected backup description record",
      "336330798": "String truncated",
      "336330799": "Warning -- record could not be restored",
      "336330800": "Gds_$send failed",
      "336330801": "No table name for data",
      "336330802": "Unexpected end of file on backup file",
      "336330803": "Database format @1 is too old to restore to",
      "336330804": "Array dimension for column @1 is invalid",
      "336330805": "Expected array version number @1 but instead found @2",
      "336330806": "Expected array dimension @1 but instead found @2",
      "336330807": "Expected XDR record length",
      "336330808": "Unexpected I/O error while @1 backup file",
      "336330809": "Adding file @1, starting at page @2",
      "336330810": "Array",
      "336330811": "Backup",
      "336330812": "    @1B(ACKUP_DATABASE)    backup database to file",
      "336330813": "		backup file is compressed",
      "336330814": "    @1D(EVICE)             backup file device type on APOLLO (CT or MT)",
      "336330815": "    @1M(ETA_DATA)          backup or restore metadata only",
      "336330816": "Blob",
      "336330817": "Cannot open backup file @1",
      "336330818": "Cannot open status and error output file @1",
      "336330819": "Closing file, committing, and finishing",
      "336330820": "Committing metadata",
      "336330821": "Commit failed on table @1",
      "336330822": "Committing secondary files",
      "336330823": "Creating index @1",
      "336330824": "Committing data for table @1",
      "336330825": "    @1C(REATE_DATABASE)    create database from backup file (restore)",
      "336330826": "Created database @1, page_size @2 bytes",
      "336330827": "Creating file @1",
      "336330828": "Creating indexes",
      "336330829": "Database @1 has a page size of @2 bytes.",
      "336330830": "    @1I(NACTIVE)           deactivate indexes during restore",
      "336330831": "Do not understand BLOB INFO item @1",
      "336330832": "Do not recognize @1 attribute @2 -- continuing",
      "336330833": "Error accessing BLOB column @1 -- continuing",
      "336330834": "Exiting before completion due to errors",
      "336330835": "Exiting before completion due to errors",
      "336330836": "Column",
      "336330837": "File",
      "336330838": "File length",
      "336330839": "Filter",
      "336330840": "Finishing, closing, and going home",
      "336330841": "Function",
      "336330842": "Function argument",
      "336330843": "Gbak version @1",
      "336330844": "Domain",
      "336330845": "Index",
      "336330846": "Trigger @1 is invalid",
      "336330847": "Legal switches are:",
      "336330848": "Length given for initial file (@1) is less than minimum (@2)",
      "336330849": "    @1E(XPAND)             no data compression",
      "336330850": "    @1L(IMBO)              ignore transactions in limbo",
      "336330851": "    @1O(NE_AT_A_TIME)      restore one table at a time",
      "336330852": "Opened file @1",
      "336330853": "    @1P(AGE_SIZE)          override default page size",
      "336330854": "Page size",
      "336330855": "Page size specified (@1 bytes) rounded up to @2 bytes",
      "336330856": "    @1Z                    print version number",
      "336330857": "Privilege",
      "336330858": "   @1 records ignored",
      "336330859": "   @1 records restored",
      "336330860": "@1 records written",
      "336330861": "    @1Y  <path>            redirect/suppress status message output",
      "336330862": "Reducing the database page size from @1 bytes to @2 bytes",
      "336330863": "Table",
      "336330864": "    @1REP(LACE_DATABASE)   replace database from backup file (restore)",
      "336330865": "    @1V(ERIFY)             report each action taken",
      "336330866": "Restore failed for record in table @1",
      "336330867": "    restoring column @1",
      "336330868": "    restoring file @1",
      "336330869": "    restoring filter @1",
      "336330870": "Restoring function @1",
      "336330871": "    restoring argument for function @1",
      "336330872": "     restoring gen id value of: @1",
      "336330873": "Restoring domain @1",
      "336330874": "    restoring index @1",
      "336330875": "    restoring privilege for user @1",
      "336330876": "Restoring data for table @1",
      "336330877": "Restoring security class @1",
      "336330878": "    restoring trigger @1",
      "336330879": "    restoring trigger message for @1",
      "336330880": "    restoring type @1 for column @2",
      "336330881": "Started transaction",
      "336330882": "Starting transaction",
      "336330883": "Security class",
      "336330884": "Switches can be abbreviated to the unparenthesized characters",
      "336330885": "Transportable backup -- data in XDR format",
      "336330886": "Trigger",
      "336330887": "Trigger message",
      "336330888": "Trigger type",
      "336330889": 'Unknown switch "@1"',
      "336330890": "Validation error on column in table @1",
      "336330891": '    Version(s) for database "@1"',
      "336330892": "View",
      "336330893": "    writing argument for function @1",
      "336330894": "    writing data for table @1",
      "336330895": "     writing gen id of: @1",
      "336330896": "         writing column @1",
      "336330897": "    writing filter @1",
      "336330898": "Writing filters",
      "336330899": "    writing function @1",
      "336330900": "Writing functions",
      "336330901": "    writing domain @1",
      "336330902": "Writing domains",
      "336330903": "    writing index @1",
      "336330904": "    writing privilege for user @1",
      "336330905": "    writing table @1",
      "336330906": "Writing tables",
      "336330907": "    writing security class @1",
      "336330908": "    writing trigger @1",
      "336330909": "    writing trigger message for @1",
      "336330910": "Writing trigger messages",
      "336330911": "Writing triggers",
      "336330912": "    writing type @1 for column @2",
      "336330913": "Writing types",
      "336330914": "Writing shadow files",
      "336330915": "    writing shadow file @1",
      "336330916": "Writing id generators",
      "336330917": "    writing generator @1 value @2",
      "336330918": "Readied database @1 for backup",
      "336330919": "Restoring table @1",
      "336330920": "Type",
      "336330921": "Gbak:",
      "336330922": "Committing metadata for table @1",
      "336330923": "Error committing metadata for table @1",
      "336330924": "    @1K(ILL)               restore without creating shadows",
      "336330925": "Cannot commit index @1",
      "336330926": "Cannot commit files",
      "336330927": "    @1T(RANSPORTABLE)      transportable backup -- data in XDR format",
      "336330928": "Closing file, committing, and finishing. @1 bytes written",
      "336330929": "    @1G(ARBAGE_COLLECT)    inhibit garbage collection",
      "336330930": "    @1IG(NORE)             ignore bad checksums",
      "336330931": "	column @1 used in index @2 seems to have vanished",
      "336330932": "Index @1 omitted because @2 of the expected @3 keys were found",
      "336330933": "    @1FA(CTOR)             blocking factor",
      "336330934": "Blocking factor parameter missing",
      "336330935": 'Expected blocking factor, encountered "@1"',
      "336330936": "A blocking factor may not be used in conjunction with device CT",
      "336330937": "Restoring generator @1 value: @2",
      "336330938": "    @1OL(D_DESCRIPTIONS)   save old style metadata descriptions",
      "336330939": "    @1N(O_VALIDITY)        do not restore database validity conditions",
      "336330940": "User name parameter missing",
      "336330941": "Password parameter missing",
      "336330942": "    @1PAS(SWORD)           Firebird password",
      "336330943": "    @1USER                 Firebird user name",
      "336330944": "Writing stored procedures",
      "336330945": "Writing stored procedure @1",
      "336330946": "Writing parameter @1 for stored procedure",
      "336330947": "Restoring stored procedure @1",
      "336330948": "    restoring parameter @1 for stored procedure",
      "336330949": "Writing exceptions",
      "336330950": "Writing exception @1",
      "336330951": "Restoring exception @1",
      "336330952": " missing parameter for the number of bytes to be skipped",
      "336330953": 'Expected number of bytes to be skipped, encountered "@1"',
      "336330954": "Adjusting an invalid decompression length from @1 to @2",
      "336330955": "Skipped @1 bytes after reading a bad attribute @2",
      "336330956": "    @1S(KIP_BAD_DATA)      skip number of bytes after reading bad data",
      "336330957": "Skipped @1 bytes looking for next valid attribute, encountered attribute @2",
      "336330958": "Writing table constraints",
      "336330959": "Writing constraint @1",
      "336330960": "Table constraint",
      "336330961": "Writing referential constraints",
      "336330962": "Writing check constraints",
      "336330963": "Writing character sets",
      "336330964": "Writing collations",
      "336330965": "Character set",
      "336330966": "Writing character set @1",
      "336330967": "Collation",
      "336330968": "Writing collation @1",
      "336330972": "Unexpected I/O error while reading from backup file",
      "336330973": "Unexpected I/O error while writing to backup file",
      "336330974": '\n\nCould not open file name "@1"',
      "336330975": '\n\nCould not write to file "@1"',
      "336330976": '\n\nCould not read from file "@1"',
      "336330977": 'Done with volume #@1, "@2"',
      "336330978": "	Press return to reopen that file, or type a new\n	name followed by return to open a different file.",
      "336330979": "Type a file name to open and hit return",
      "336330980": "  Name: ",
      "336330981": "\n\nERROR: Backup incomplete",
      "336330982": "Expected backup start time @1, found @2",
      "336330983": "Expected backup database @1, found @2",
      "336330984": "Expected volume number @1, found volume @2",
      "336330985": "Could not drop database @1 (no privilege or database might be in use)",
      "336330986": "Skipped bad security class entry: @1",
      "336330987": "Unknown V3 SUB_TYPE: @1 in FIELD: @2.",
      "336330988": "Converted V3 sub_type: @1 to character_set_id: @2 and collate_id: @3.",
      "336330989": "Converted V3 scale: @1 to character_set_id: @2 and callate_id: @3.",
      "336330990": "System memory exhausted",
      "336330991": "    @1NT                   Non-Transportable backup file format",
      "336330992": 'Index "@1" failed to activate because:',
      "336330993": "  The unique index has duplicate values or NULLs.",
      "336330994": "  Delete or Update duplicate values or NULLs, and activate index with",
      "336330995": '  ALTER INDEX "@1" ACTIVE;',
      "336330996": "  Not enough disk space to create the sort file for an index.",
      "336330997": "  Set the TMP environment variable to a directory on a filesystem that does have enough space, and activate index with",
      "336330998": "Database is not online due to failure to activate one or more indices.",
      "336330999": "Run gfix -online to bring database online without active indices.",
      "336331000": "Writing SQL roles",
      "336331001": "    writing SQL role: @1",
      "336331002": "SQL role",
      "336331003": "    restoring SQL role: @1",
      "336331004": "    @1RO(LE)               Firebird SQL role",
      "336331005": "SQL role parameter missing",
      "336331006": "    @1CO(NVERT)            backup external files as tables",
      "336331007": "Gbak: WARNING:",
      "336331008": "Gbak: ERROR:",
      "336331009": "    @1BU(FFERS)            override page buffers default",
      "336331010": "Page buffers parameter missing",
      "336331011": 'Expected page buffers, encountered "@1"',
      "336331012": "Page buffers is allowed only on restore or create",
      "336331013": 'Starting with volume #@1, "@2"',
      "336331014": "Size specification either missing or incorrect for file @1",
      "336331015": "File @1 out of sequence",
      "336331016": "Can't join -- one of the files missing",
      "336331017": " standard input is not supported when using join operation",
      "336331018": "Standard output is not supported when using split operation or in verbose mode",
      "336331019": "Backup file @1 might be corrupt",
      "336331020": "Database file specification missing",
      "336331021": "Can't write a header record to file @1",
      "336331022": "Free disk space exhausted",
      "336331023": "File size given (@1) is less than minimum allowed (@2)",
      "336331024": "Warning -- free disk space exhausted for file @1, the rest of the bytes (@2) will be written to file @3",
      "336331025": "Service name parameter missing",
      "336331026": "Cannot restore over current database, must be SYSDBA or owner of the existing database.",
      "336331028": "    @1USE_(ALL_SPACE)      do not reserve space for record versions",
      "336331029": "    @1SE(RVICE)            use services manager",
      "336331030": '    @1MO(DE) <access>      "read_only" or "read_write" access',
      "336331031": '"read_only" or "read_write" required',
      "336331032": "Setting database to read-only access",
      "336331033": "Just data ignore all constraints etc.",
      "336331034": "Restoring data only ignoring foreign key, unique, not null & other constraints",
      "336331035": "Closing file, committing, and finishing. @1 bytes written",
      "336331036": "    @1R(ECREATE_DATABASE) [O(VERWRITE)] create (or replace if OVERWRITE used)\\n				database from backup file (restore)",
      "336331037": "    activating and creating deferred index @1",
      "336331038": "Check constraint",
      "336331039": "Exception",
      "336331040": "Array dimensions",
      "336331041": "Generator",
      "336331042": "Procedure",
      "336331043": "Procedure parameter",
      "336331044": "Referential constraint",
      "336331045": "Type (in RDB$TYPES)",
      "336331046": "    @1NOD(BTRIGGERS)       do not run database triggers",
      "336331047": "    @1TRU(STED)            use trusted authentication",
      "336331048": "Writing names mapping",
      "336331049": "    writing map for @1",
      "336331050": "    restoring map for @1",
      "336331051": "Name mapping",
      "336331052": "Cannot restore arbitrary mapping",
      "336331053": "Restoring names mapping",
      "336331054": "    @1FIX_FSS_D(ATA)       fix malformed UNICODE_FSS data",
      "336331055": "    @1FIX_FSS_M(ETADATA)   fix malformed UNICODE_FSS metadata",
      "336331056": "Character set parameter missing",
      "336331057": "Character set @1 not found",
      "336331058": "    @1FE(TCH_PASSWORD)     fetch password from file",
      "336331059": "Too many passwords provided",
      "336331060": "Could not open password file @1, errno @2",
      "336331061": "Could not read password file @1, errno @2",
      "336331062": "Empty password file @1",
      "336331063": "Attribute @1 was already processed for exception @2",
      "336331064": "Skipping attribute @1 because the message already exists for exception @2",
      "336331065": "Trying to recover from unexpected attribute @1 due to wrong message length for exception @2",
      "336331066": "Attribute not specified for storing text bigger than 255 bytes",
      "336331067": "Unable to store text bigger than 65536 bytes",
      "336331068": "Failed while adjusting the security class name",
      "336331069": "Usage:",
      "336331070": "     gbak -b <db set> <backup set> [backup options] [general options]",
      "336331071": "     gbak -c <backup set> <db set> [restore options] [general options]",
      "336331072": "     <db set> = <database> | <db1 size1>...<dbN> (size in db pages)",
      "336331073": "     <backup set> = <backup> | <bk1 size1>...<bkN> (size in bytes = n[K|M|G])",
      "336331074": "     -recreate overwrite and -replace can be used instead of -c",
      "336331075": "Backup options are:",
      "336331076": "Restore options are:",
      "336331077": "General options are:",
      "336331078": "Verbose interval value parameter missing",
      "336331079": "Verbose interval value cannot be smaller than @1",
      "336331080": "    @1VERBI(NT) <n>        verbose information with explicit interval",
      "336331081": "Verify (verbose) and verbint options are mutually exclusive",
      "336331082": "Option -@1 is allowed only on restore or create",
      "336331083": "Option -@1 is allowed only on backup",
      "336331084": "Options -@1 and -@2 are mutually exclusive",
      "336331085": 'Parameter for option -@1 was already specified with value "@2"',
      "336331086": "Option -@1 was already specified",
      "336331087": "Writing package @1",
      "336331088": "Writing packages",
      "336331089": "Restoring package @1",
      "336331090": "Package",
      "336331091": "Dependency depth greater than @1 for view @2",
      "336331092": "Value greater than @1 when calculating length of rdb$db_key for view @2",
      "336331093": "Invalid metadata detected. Use -FIX_FSS_METADATA option.",
      "336331094": "Invalid data detected. Use -FIX_FSS_DATA option.",
      "336331095": "Text for attribute @1 is too large in @2, truncating to @3 bytes",
      "336331096": "Expected backup version @2..@3.  Found @1",
      "336331097": "    writing view @1",
      "336331098": "    table @1 is a view",
      "336331099": "Writing security classes",
      "336331100": "Database format @1 is too old to backup",
      "336331101": "Backup version is @1",
      "336331102": "Adjusting system generators",
      "336331103": "Error closing database, but backup file is OK",
      "336331104": "Database",
      "336331105": "Required mapping attributes are missing in backup file",
      "336331106": "Missing regular expression to skip tables",
      "336331107": "    @1SKIP_D(ATA)          skip data for table",
      "336331108": "Regular expression to skip tables was already set",
      "336331109": "Adjusting views dbkey length",
      "336331110": "Updating ownership of packages, procedures and tables",
      "336331111": "Adding missing privileges",
      "336331112": "Adjusting the ONLINE and FORCED WRITES flags",
      "336331113": "    @1ST(ATISTICS) TDRW    show statistics:",
      "336331114": "        T                 time from start",
      "336331115": "        D                 delta time",
      "336331116": "        R                 page reads",
      "336331117": "        W                 page writes",
      "336331118": "Statistics parameter missing",
      "336331119": 'Wrong char "@1" at statistics parameter',
      "336331120": "Too many chars at statistics parameter",
      "336331121": "Total statistics",
      "336331122": "Could not append BLOB data to batch",
      "336331123": "Could not start batch when restoring table @1, trying old way",
      "336331124": "    @1KEYNAME              name of a key to be used for encryption",
      "336331125": "    @1CRYPT                crypt plugin name",
      "336331126": "    @1ZIP                  backup file is in zip compressed format",
      "336331127": "Keyname parameter missing",
      "336331128": "Key holder parameter missing but backup file is encrypted",
      "336331129": "CryptPlugin parameter missing",
      "336331130": "Unknown crypt plugin name - use -CRYPT switch",
      "336331131": "Inflate error @1",
      "336331132": "Deflate error @1",
      "336331133": "Key holder parameter missing",
      "336331134": "    @1KEYHOLDER            name of a key holder plugin",
      "336331135": "Decompression stream init error @1",
      "336331136": "Compression stream init error @1",
      "336331137": "Invalid reply from getInfo() when waiting for DB encryption",
      "336331138": "Problems with just created database encryption",
      "336331139": "Skipped trigger @1 on system table @2",
      "336331140": "    @1INCLUDE(_DATA)       backup data of table(s)",
      "336331141": "Missing regular expression to include tables",
      "336331142": "Regular expression to include tables was already set",
      "336331143": "Writing database create grants",
      "336331144": "    database create grant for @1",
      "336331145": "    restoring database create grant for @1",
      "336331146": "Restoring database create grants",
      "336331147": "Database create grant",
      "336331148": "Writing publications",
      "336331149": "    writing publication @1",
      "336331150": "    writing publication for table @1",
      "336331151": "Restoring publication @1",
      "336331152": "Publication",
      "336331153": "Restoring publication for table @1",
      "336331154": "Publication for table",
      "336331155": '    @1REPLICA <mode>      "none", "read_only" or "read_write" replica mode',
      "336331156": '"none", "read_only" or "read_write" required',
      "336331157": "Could not access batch parameters",
      "336331158": "    @1PAR(ALLEL)           parallel workers",
      "336331159": "Parallel workers parameter missing",
      "336331160": 'Expected parallel workers, encountered "@1"',
      "336331161": "    @1D(IRECT_IO)          direct IO for backup file(s)",
      "336331162": "Use up to @1 parallel workers",
      "336331163": "Writing schema @1",
      "336331164": "Writing schemas",
      "336331165": "Restoring schema @1",
      "336331166": "Schema",
      "336331167": "    @1SKIP_SCHEMA_D(ATA)    skip data for schema",
      "336331168": "    @1INCLUDE_SCHEMA_D(ATA) backup data of schema(s)",
      "336331169": "Missing regular expression to skip schemas",
      "336331170": "Missing regular expression to include schemas",
      "336331171": "Regular expression to skip schemas was already set",
      "336331172": "Regular expression to include schemas was already set",
      "336331173": "Migrating @1 plugin objects to schema @2",
      "336331174": "Error migrating @1 plugin objects to schema @2. Plugin objects will be in inconsistent state:",
      "336331175": "Writing constants",
      "336331176": "Writing constant %s",
      "336331177": "Constant (in RDB$CONSTANTS)",
      "336331178": "Restoring constant %s",
      "336331179": "Skipping data for table @1",
      "336331180": "Invalid column @1 in table @2: @3",
      "336331181": "Invalid record length for table @1",
      "336331182": "FAST_PATH requires the -service option",
      "336331183": "    @1FAST(_PATH)          fast-path data transfer (requires -service)",
      "336331184": "Cannot obtain transaction snapshot number for FAST_PATH backup",
      "336331185": "Writing tablespaces",
      "336331186": "Writing tablespace @1",
      "336331187": "Restoring tablespace @1",
      "336331188": "Tablespace",
      "336331189": "    @1TS_MAP(PING_FILE) <mapping file>         mapping file for tablespaces",
      "336331190": 'Path to tablespace @1 is not specified (original path: "@2")',
      "336331191": "    @1TS_ORIG(INAL_PATHS)        restore tablespaces to their original paths",
      "336331192": "    @1TS <tablespace> <path>     set a path for a tablespace",
      "336331193": "Parameter for option -@1 is missing",
      "336331194": 'Cannot open mapping file "@1"',
      "336396289": "Firebird error",
      "336396362": "Rollback not performed",
      "336396364": "Connection error",
      "336396365": "Connection not established",
      "336396366": "Connection authorization failure.",
      "336396375": "Deadlock",
      "336396376": "Unsuccessful execution caused by deadlock.",
      "336396377": "Record from transaction @1 is stuck in limbo",
      "336396379": "Operation completed with errors",
      "336396382": "The SQL statement cannot be executed",
      "336396384": "Unsuccessful execution caused by an unavailable resource.",
      "336396386": "Unsuccessful execution caused by a system error that precludes successful execution of subsequent statements",
      "336396387": "Unsuccessful execution caused by system error that does not preclude successful execution of subsequent statements",
      "336396446": "Wrong numeric type",
      "336396447": "Too many versions",
      "336396448": "Intermediate journal file full",
      "336396449": "Journal file wrong format",
      "336396450": "Database @1 shutdown in @2 seconds",
      "336396451": "Restart shared cache manager",
      "336396452": "Exception @1",
      "336396453": "Bad checksum",
      "336396454": "Refresh range number @1 not found",
      "336396455": "Expression evaluation not supported",
      "336396456": "FOREIGN KEY column count does not match PRIMARY KEY",
      "336396457": "Attempt to define a second PRIMARY KEY for the same table",
      "336396458": "Column used with aggregate",
      "336396459": "Invalid column reference",
      "336396460": "Invalid key position",
      "336396461": "Invalid direction for find operation",
      "336396462": "Invalid statement handle",
      "336396463": "Invalid lock handle",
      "336396464": "Invalid lock level @1",
      "336396465": "Invalid bookmark handle",
      "336396468": "Wrong or obsolete version",
      "336396471": "The INSERT, UPDATE, DELETE, DDL or authorization statement cannot be executed because the transaction is inquiry only",
      "336396472": "External file could not be opened for output",
      "336396477": "Multiple rows in singleton select",
      "336396478": "No subqueries permitted for VIEW WITH CHECK OPTION",
      "336396479": "DISTINCT, GROUP or HAVING not permitted for VIEW WITH CHECK OPTION",
      "336396480": "Only one table allowed for VIEW WITH CHECK OPTION",
      "336396481": "No WHERE clause for VIEW WITH CHECK OPTION",
      "336396482": "Only simple column names permitted for VIEW WITH CHECK OPTION",
      "336396484": "An error was found in the application program input parameters for the SQL statement.",
      "336396485": "Invalid insert or update value(s): object columns are constrained - no 2 table rows can have duplicate column values",
      "336396486": "Arithmetic overflow or division by zero has occurred.",
      "336396594": "Cannot access column @1 in view @2",
      "336396595": "Too many concurrent executions of the same request",
      "336396596": "Maximum indexes per table (@1) exceeded",
      "336396597": "New record size of @1 bytes is too big",
      "336396598": "Segments not allowed in expression index @1",
      "336396599": "Wrong page type",
      "336396603": "Invalid ARRAY or BLOB operation",
      "336396611": "@1 extension error",
      "336396624": 'Key size exceeds implementation restriction for index "@1"',
      "336396625": "Definition error for index @1",
      "336396628": "Cannot create index",
      "336396651": "Duplicate specification of @1 - not supported",
      "336396663": "The insert failed because a column definition includes validation constraints.",
      "336396670": "Cannot delete object referenced by another object",
      "336396671": "Cannot modify object referenced by another object",
      "336396672": "Object is referenced by another object",
      "336396673": "Lock on conflicts with existing lock",
      "336396681": "This operation is not defined for system tables.",
      "336396683": "Inappropriate self-reference of column",
      "336396684": "Illegal array dimension range",
      "336396687": "Database or file exists",
      "336396688": "Sort error: corruption in data structure",
      "336396689": "Node not supported",
      "336396690": "Shadow number must be a positive integer",
      "336396691": "Preceding file did not specify length, so @1 must include starting page number",
      "336396692": "Illegal operation when at beginning of stream",
      "336396693": "The current position is on a crack",
      "336396735": "Cannot modify an existing user privilege",
      "336396736": "User does not have the privilege to perform operation",
      "336396737": "This user does not have privilege to perform this operation on this object.",
      "336396756": "Transaction marked invalid by I/O error",
      "336396757": "Cannot prepare a CREATE DATABASE/SCHEMA statement",
      "336396758": 'Violation of FOREIGN KEY constraint "@1"',
      "336396769": "The prepare statement identifies a prepare statement with an open cursor",
      "336396770": "Unknown statement or request",
      "336396778": "Attempt to update non-updatable cursor",
      "336396780": "The cursor identified in the UPDATE or DELETE statement is not positioned on a row.",
      "336396784": "Unknown cursor",
      "336396786": "The cursor identified in an OPEN statement is already open.",
      "336396787": "The cursor identified in a FETCH or CLOSE statement is not open.",
      "336396875": "Overflow occurred during data type conversion.",
      "336396881": "Null segment of UNIQUE KEY",
      "336396882": "Subscript out of bounds",
      "336396886": "Data operation not supported",
      "336396887": "Invalid comparison operator for find operation",
      "336396974": "Cannot transliterate character between character sets",
      "336396975": "Count of column list and variable list do not match",
      "336396985": "Incompatible column/host variable data type",
      "336396991": "Operation violates CHECK constraint @1 on view or table",
      "336396992": "Internal Firebird consistency check (invalid RDB$CONSTRAINT_TYPE)",
      "336396993": "Cannot update constraints (RDB$RELATION_CONSTRAINTS).",
      "336396994": "Cannot delete CHECK constraint entry (RDB$CHECK_CONSTRAINTS)",
      "336396995": "Cannot update constraints (RDB$CHECK_CONSTRAINTS).",
      "336396996": "Cannot update constraints (RDB$REF_CONSTRAINTS).",
      "336396997": "Column used in a PRIMARY constraint must be NOT NULL.",
      "336397004": "Index @1 cannot be used in the specified plan",
      "336397005": "Table @1 is referenced in the plan but not the from list",
      "336397006": "The table @1 is referenced twice; use aliases to differentiate",
      "336397007": "Table @1 is not referenced in plan",
      "336397027": "Log file specification partition error",
      "336397028": "Cache or Log redefined",
      "336397029": "Write-ahead Log with shadowing configuration not allowed",
      "336397030": "Overflow log specification required for round-robin log",
      "336397031": "WAL defined; Cache Manager must be started first",
      "336397033": "Write-ahead Log without shared cache configuration not allowed",
      "336397034": "Cannot start WAL writer for the database @1",
      "336397035": "WAL writer synchronization error for the database @1",
      "336397036": "WAL setup error.  Please see Firebird log.",
      "336397037": "WAL buffers cannot be increased.  Please see Firebird log.",
      "336397038": "WAL writer - Journal server communication error.  Please see Firebird log.",
      "336397039": "WAL I/O error.  Please see Firebird log.",
      "336397040": "Unable to roll over; please see Firebird log.",
      "336397041": "Obsolete",
      "336397042": "Obsolete",
      "336397043": "Obsolete",
      "336397044": "Obsolete",
      "336397045": "Database does not use Write-ahead Log",
      "336397046": "Cannot roll over to the next log file @1",
      "336397047": "Obsolete",
      "336397048": "Obsolete",
      "336397049": "Cache or Log size too small",
      "336397050": "Log record header too small at offset @1 in log file @2",
      "336397051": "Incomplete log record at offset @1 in log file @2",
      "336397052": "Unexpected end of log file @1 at offset @2",
      "336397053": "Database name in the log file @1 is different",
      "336397054": "Log file @1 not closed properly; database recovery may be required",
      "336397055": "Log file @1 not latest in the chain but open flag still set",
      "336397056": "Invalid version of log file @1",
      "336397057": "Log file header of @1 too small",
      "336397058": "Obsolete",
      "336397069": "Table @1 is not defined",
      "336397080": "Invalid ORDER BY clause",
      "336397082": "Column does not belong to referenced table",
      "336397083": "Column @1 is not defined in table @2",
      "336397084": "Undefined name",
      "336397085": "Ambiguous column reference.",
      "336397116": "Function @1 is not defined",
      "336397117": "Invalid data type, length, or value",
      "336397118": "Invalid number of arguments",
      "336397126": "Dbkey not available for multi-table views",
      "336397130": "Number of columns does not match select list",
      "336397131": "Must specify column name for view select expression",
      "336397133": "@1 is not a valid base table of the specified view",
      "336397137": "This column cannot be updated because it is derived from an SQL function or expression.",
      "336397138": "The object of the INSERT, DELETE or UPDATE statement is a view for which the requested operation is not permitted.",
      "336397183": "Invalid String",
      "336397184": "Invalid token",
      "336397185": "Invalid numeric literal",
      "336397203": "An error occurred while trying to update the security database",
      "336397204": "Non-SQL security class defined",
      "336397205": "ODS versions before ODS@1 are not supported",
      "336397206": "Table @1 does not exist",
      "336397207": "View @1 does not exist",
      "336397208": "At line @1, column @2",
      "336397209": "At unknown line and column",
      "336397210": "Column @1 cannot be repeated in @2 statement",
      "336397211": "Too many values (more than @1) in member list to match against",
      "336397212": "Array and BLOB data types not allowed in computed field",
      "336397213": "Implicit domain name @1 not allowed in user created domain",
      "336397214": "Scalar operator used on field @1 which is not an array",
      "336397215": "Cannot sort on more than 255 items",
      "336397216": "Cannot group on more than 255 items",
      "336397217": "Cannot include the same field (@1.@2) twice in the ORDER BY clause with conflicting sorting options",
      "336397218": "Column list from derived table @1 has more columns than the number of items in its SELECT statement",
      "336397219": "Column list from derived table @1 has less columns than the number of items in its SELECT statement",
      "336397220": "No column name specified for column number @1 in derived table @2",
      "336397221": "Column @1 was specified multiple times for derived table @2",
      "336397222": "Internal dsql error: alias type expected by pass1_expand_select_node",
      "336397223": "Internal dsql error: alias type expected by pass1_field",
      "336397224": "Internal dsql error: column position out of range in pass1_union_auto_cast",
      "336397225": "Recursive CTE member (@1) can refer itself only in FROM clause",
      "336397226": "CTE '@1' has cyclic dependencies",
      "336397227": "Recursive member of CTE can't be member of an outer join",
      "336397228": "Recursive member of CTE can't reference itself more than once",
      "336397229": "Recursive CTE (@1) must be an UNION",
      "336397230": "CTE '@1' defined non-recursive member after recursive",
      "336397231": "Recursive member of CTE '@1' has @2 clause",
      "336397232": "Recursive members of CTE (@1) must be linked with another members via UNION ALL",
      "336397233": "Non-recursive member is missing in CTE '@1'",
      "336397234": "WITH clause can't be nested",
      "336397235": "Column @1 appears more than once in USING clause",
      "336397236": "Feature is not supported in dialect @1",
      "336397237": 'CTE "@1" is not used in query',
      "336397238": "Column @1 appears more than once in ALTER VIEW",
      "336397239": "@1 is not supported inside IN AUTONOMOUS TRANSACTION block",
      "336397240": "Unknown node type @1 in dsql/GEN_expr",
      "336397241": "Argument for @1 in dialect 1 must be string or numeric",
      "336397242": "Argument for @1 in dialect 3 must be numeric",
      "336397243": "Strings cannot be added to or subtracted from DATE or TIME types",
      "336397244": "Invalid data type for subtraction involving DATE, TIME or TIMESTAMP types",
      "336397245": "Adding two DATE values or two TIME values is not allowed",
      "336397246": "DATE value cannot be subtracted from the provided data type",
      "336397247": "Strings cannot be added or subtracted in dialect 3",
      "336397248": "Invalid data type for addition or subtraction in dialect 3",
      "336397249": "Invalid data type for multiplication in dialect 1",
      "336397250": "Strings cannot be multiplied in dialect 3",
      "336397251": "Invalid data type for multiplication in dialect 3",
      "336397252": "Division in dialect 1 must be between numeric data types",
      "336397253": "Strings cannot be divided in dialect 3",
      "336397254": "Invalid data type for division in dialect 3",
      "336397255": "Strings cannot be negated (applied the minus operator) in dialect 3",
      "336397256": "Invalid data type for negation (minus operator)",
      "336397257": "Cannot have more than 255 items in DISTINCT / UNION DISTINCT list",
      "336397258": "ALTER CHARACTER SET @1 failed",
      "336397259": "COMMENT ON @1 failed",
      "336397260": "CREATE FUNCTION @1 failed",
      "336397261": "ALTER FUNCTION @1 failed",
      "336397262": "CREATE OR ALTER FUNCTION @1 failed",
      "336397263": "DROP FUNCTION @1 failed",
      "336397264": "RECREATE FUNCTION @1 failed",
      "336397265": "CREATE PROCEDURE @1 failed",
      "336397266": "ALTER PROCEDURE @1 failed",
      "336397267": "CREATE OR ALTER PROCEDURE @1 failed",
      "336397268": "DROP PROCEDURE @1 failed",
      "336397269": "RECREATE PROCEDURE @1 failed",
      "336397270": "CREATE TRIGGER @1 failed",
      "336397271": "ALTER TRIGGER @1 failed",
      "336397272": "CREATE OR ALTER TRIGGER @1 failed",
      "336397273": "DROP TRIGGER @1 failed",
      "336397274": "RECREATE TRIGGER @1 failed",
      "336397275": "CREATE COLLATION @1 failed",
      "336397276": "DROP COLLATION @1 failed",
      "336397277": "CREATE DOMAIN @1 failed",
      "336397278": "ALTER DOMAIN @1 failed",
      "336397279": "DROP DOMAIN @1 failed",
      "336397280": "CREATE EXCEPTION @1 failed",
      "336397281": "ALTER EXCEPTION @1 failed",
      "336397282": "CREATE OR ALTER EXCEPTION @1 failed",
      "336397283": "RECREATE EXCEPTION @1 failed",
      "336397284": "DROP EXCEPTION @1 failed",
      "336397285": "CREATE SEQUENCE @1 failed",
      "336397286": "CREATE TABLE @1 failed",
      "336397287": "ALTER TABLE @1 failed",
      "336397288": "DROP TABLE @1 failed",
      "336397289": "RECREATE TABLE @1 failed",
      "336397290": "CREATE PACKAGE @1 failed",
      "336397291": "ALTER PACKAGE @1 failed",
      "336397292": "CREATE OR ALTER PACKAGE @1 failed",
      "336397293": "DROP PACKAGE @1 failed",
      "336397294": "RECREATE PACKAGE @1 failed",
      "336397295": "CREATE PACKAGE BODY @1 failed",
      "336397296": "DROP PACKAGE BODY @1 failed",
      "336397297": "RECREATE PACKAGE BODY @1 failed",
      "336397298": "CREATE VIEW @1 failed",
      "336397299": "ALTER VIEW @1 failed",
      "336397300": "CREATE OR ALTER VIEW @1 failed",
      "336397301": "RECREATE VIEW @1 failed",
      "336397302": "DROP VIEW @1 failed",
      "336397303": "DROP SEQUENCE @1 failed",
      "336397304": "RECREATE SEQUENCE @1 failed",
      "336397305": "DROP INDEX @1 failed",
      "336397306": "DROP FILTER @1 failed",
      "336397307": "DROP SHADOW @1 failed",
      "336397308": "DROP ROLE @1 failed",
      "336397309": "DROP USER @1 failed",
      "336397310": "CREATE ROLE @1 failed",
      "336397311": "ALTER ROLE @1 failed",
      "336397312": "ALTER INDEX @1 failed",
      "336397313": "ALTER DATABASE failed",
      "336397314": "CREATE SHADOW @1 failed",
      "336397315": "DECLARE FILTER @1 failed",
      "336397316": "CREATE INDEX @1 failed",
      "336397317": "CREATE USER @1 failed",
      "336397318": "ALTER USER @1 failed",
      "336397319": "GRANT failed",
      "336397320": "REVOKE failed",
      "336397321": "Recursive member of CTE cannot use aggregate or window function",
      "336397322": "@2 MAPPING @1 failed",
      "336397323": "ALTER SEQUENCE @1 failed",
      "336397324": "CREATE GENERATOR @1 failed",
      "336397325": "SET GENERATOR @1 failed",
      "336397326": "WITH LOCK can be used only with a single physical table",
      "336397327": "FIRST/SKIP cannot be used with OFFSET/FETCH or ROWS",
      "336397328": "WITH LOCK cannot be used with aggregates",
      "336397329": "WITH LOCK cannot be used with @1",
      "336397330": "Number of arguments (@1) exceeds the maximum (@2) number of EXCEPTION USING arguments",
      "336397331": "String literal with @1 bytes exceeds the maximum length of @2 bytes",
      "336397332": "String literal with @1 characters exceeds the maximum length of @2 characters for the @3 character set",
      "336397333": "Too many BEGIN...END nesting. Maximum level is @1",
      "336397334": "RECREATE USER @1 failed",
      "336397335": "The number of fields exceeds the limit for the @1 operator. Expected @2, received @3",
      "336397336": "CREATE SCHEMA @1 failed",
      "336397337": "DROP SCHEMA @1 failed",
      "336397338": "RECREATE SCHEMA @1 failed",
      "336397339": "ALTER SCHEMA @1 failed",
      "336397340": "CREATE OR ALTER SCHEMA @1 failed",
      "336397341": "CREATE CONSTANT @1 failed",
      "336397342": "ALTER CONSTANT @1 failed",
      "336397343": "CREATE OR ALTER CONSTANT @1 failed",
      "336397344": "CREATE TABLESPACE @1 failed",
      "336397345": "ALTER TABLESPACE @1 failed",
      "336397346": "CREATE OR ALTER TABLESPACE @1 failed",
      "336397347": "DROP TABLESPACE @1 failed",
      "336397348": "RECREATE TABLESPACE @1 failed",
      "336461924": "Row not found for fetch, update or delete, or the result of a query is an empty table.",
      "336461925": "Segment buffer length shorter than expected",
      "336462125": "Datatype needs modification",
      "336462436": "Duplicate column or domain name found.",
      "336723969": "GSEC>",
      "336723970": "Gsec",
      "336723971": "ADD            add user",
      "336723972": "DELETE         delete user",
      "336723973": "DISPLAY        display user(s)",
      "336723974": "MODIFY         modify user",
      "336723975": "PW             user's password",
      "336723976": "UID            user's ID",
      "336723977": "GID            user's group ID",
      "336723978": "PROJ           user's project name",
      "336723979": "ORG            user's organization name",
      "336723980": "FNAME          user's first name",
      "336723981": "MNAME          user's middle name/initial",
      "336723982": "LNAME          user's last name",
      "336723983": "Unable to open database",
      "336723984": "Error in switch specifications",
      "336723985": "No operation specified",
      "336723986": "No user name specified",
      "336723987": "Add record error",
      "336723988": "Modify record error",
      "336723989": "Find/modify record error",
      "336723990": "Record not found for user: @1",
      "336723991": "Delete record error",
      "336723992": "Find/delete record error",
      "336723993": "Users defined for node",
      "336723994": "     user name                    uid   gid admin     full name",
      "336723995": "------------------------------------------------------------------------------------------------",
      "336723996": "Find/display record error",
      "336723997": "Invalid parameter, no switch defined",
      "336723998": "Operation already specified",
      "336723999": "Password already specified",
      "336724000": "Uid already specified",
      "336724001": "Gid already specified",
      "336724002": "Project already specified",
      "336724003": "Organization already specified",
      "336724004": "First name already specified",
      "336724005": "Middle name already specified",
      "336724006": "Last name already specified",
      "336724007": "Gsec version",
      "336724008": "Invalid switch specified",
      "336724009": "Ambiguous switch specified",
      "336724010": "No operation specified for parameters",
      "336724011": "No parameters allowed for this operation",
      "336724012": "Incompatible switches specified",
      "336724013": "Gsec utility - maintains user password database",
      "336724014": "Command line usage:",
      "336724015": "<command> [ <parameter> ... ]",
      "336724016": "Interactive usage:",
      "336724017": "Available commands:",
      "336724018": "Adding a new user:",
      "336724019": "Add <name> [ <parameter> ... ]",
      "336724020": "Deleting a current user:",
      "336724021": "Delete <name>",
      "336724022": "Displaying all users:",
      "336724023": "Display",
      "336724024": "Displaying one user:",
      "336724025": "Display <name>",
      "336724026": "Modifying a user's parameters:",
      "336724027": "Modify <name> <parameter> [ <parameter> ... ]",
      "336724028": "Help:",
      "336724029": "? (interactive only)",
      "336724030": "Help",
      "336724031": "Quit interactive session:",
      "336724032": "Quit (interactive only)",
      "336724033": "Available parameters:",
      "336724034": "-pw <password>",
      "336724035": "-uid <uid>",
      "336724036": "-gid <uid>",
      "336724037": "-proj <projectname>",
      "336724038": "-org <organizationname>",
      "336724039": "-fname <firstname>",
      "336724040": "-mname <middlename>",
      "336724041": "-lname <lastname>",
      "336724042": "Gsec - memory allocation error",
      "336724043": "Gsec error",
      "336724044": "Invalid user name (maximum 31 bytes allowed)",
      "336724045": "Warning - maximum 8 significant bytes of password used",
      "336724046": "Database already specified",
      "336724047": "Database administrator name already specified",
      "336724048": "Database administrator password already specified",
      "336724049": "SQL role name already specified",
      "336724050": "[ <options> ... ]",
      "336724051": "Available options:",
      "336724052": "-user <database administrator name>",
      "336724053": "-password <database administrator password>",
      "336724054": "-role <database administrator SQL role name>",
      "336724055": "-database <database to manage>",
      "336724056": "-z",
      "336724057": "Displaying version number:",
      "336724058": "Z (interactive only)",
      "336724059": "-trusted (use trusted authentication)",
      "336724060": "Invalid switch specified in interactive mode",
      "336724061": "Error closing security database",
      "336724062": "Error releasing request in security database",
      "336724063": "-fetch_password <file to fetch password from>",
      "336724064": "Error fetching password from file",
      "336724065": "Error changing AUTO ADMINS MAPPING in security database",
      "336724066": "Changing admins mapping to RDB$ADMIN role in security database:",
      "336724067": "Invalid parameter for -MAPPING, only SET or DROP is accepted",
      "336724068": "Mapping {set|drop}",
      "336724069": "Use gsec -? to get help",
      "336724070": "-admin {yes|no}",
      "336724071": "Invalid parameter for -ADMIN, only YES or NO is accepted",
      "336724072": "Not enough privileges to complete operation",
      "336920577": "Found unknown switch",
      "336920578": "Please retry, giving a database name",
      "336920579": "Wrong ODS version, expected @1, encountered @2",
      "336920580": "Unexpected end of database file.",
      "336920581": "Gstat version @1",
      "336920582": '\nDatabase "@1"',
      "336920583": "\n\nDatabase file sequence:",
      "336920584": "File @1 continues as file @2",
      "336920585": "File @1 is the @2 file",
      "336920586": "\nAnalyzing database pages ...",
      "336920587": "    Primary pointer page: @1, Index root page: @2",
      "336920588": "    Data pages: @1, data page slots: @2, average fill: @3",
      "336920589": "    Fill distribution:",
      "336920590": "    Index @1 (@2)",
      "336920591": "	Depth: @1, leaf buckets: @2, nodes: @3",
      "336920592": "	Average data length: @1, total dup: @2, max dup: @3",
      "336920593": "	Fill distribution:",
      "336920594": "    Expected data on page @1",
      "336920595": "    Expected b-tree bucket on page @1 from @2",
      "336920596": 'Unknown switch "@1"',
      "336920597": "Available switches:",
      "336920598": "    -a      analyze data and index pages",
      "336920599": "    -d      analyze data pages",
      "336920600": "    -h      analyze header page ONLY",
      "336920601": "    -i      analyze index leaf pages",
      "336920602": "    -l      analyze log page",
      "336920603": "    -s      analyze system relations in addition to user tables",
      "336920604": "    -z      display version number",
      "336920605": "Can't open database file @1",
      "336920606": "Can't read a database page",
      "336920607": "System memory exhausted",
      "336920608": "    -u      username",
      "336920609": "    -p      password",
      "336920610": "    -r      analyze average record and version length",
      "336920611": "    -t      tablename <tablename2...> (case sensitive)",
      "336920612": "    -tr     use trusted authentication",
      "336920613": "    -fetch  fetch password from file",
      "336920614": "Option -h is incompatible with options -a, -d, -i, -r, -schema, -s and -t",
      "336920615": "Usage:   gstat [options] <database> or gstat <database> [options]",
      "336920616": "Database name was already specified",
      "336920617": "Option -t needs a table name",
      "336920618": "Option -t got a too long table name @1",
      "336920619": "Option -t accepts several table names only if used after <database>",
      "336920620": "Table @1 not found",
      "336920621": "Use gstat -? to get help",
      "336920622": "    Primary pages: @1, secondary pages: @2, swept pages: @3",
      "336920623": "    Big record pages: @1",
      "336920624": "    Blobs: @1, total length: @2, blob pages: @3",
      "336920625": "        Level 0: @1, Level 1: @2, Level 2: @3",
      "336920626": "Option -e is incompatible with options -a, -d, -h, -i, -r, -schema, -s and -t",
      "336920627": "    -e      analyze database encryption",
      "336920628": "Data pages: total @1, encrypted @2, non-crypted @3",
      "336920629": "Index pages: total @1, encrypted @2, non-crypted @3",
      "336920630": "Blob pages: total @1, encrypted @2, non-crypted @3",
      "336920631": "No encrypted database support, only -e and -h can be used",
      "336920632": "    Empty pages: @1, full pages: @2",
      "336920633": "    -role   SQL role name",
      "336920634": "Other pages: total @1, ENCRYPTED @2 (DB problem!), non-crypted @3",
      "336920635": "Gstat execution time @1",
      "336920636": "Gstat completion time @1",
      "336920637": "    Expected page inventory page @1",
      "336920638": "Generator pages: total @1, encrypted @2, non-crypted @3",
      "336920639": "    Table size: @1 bytes",
      "336920640": "        Level @1: @2, total length: @3, blob pages: @4",
      "336920641": "    -sch    schemaname <schemaname2...> (case sensitive)",
      "336920642": "Option -sch needs a schema name",
      "336920643": "Option -sch got a too long schema name @1",
      "336920644": "    -ts     tablespacename <tablespacename2...> (case sensitive)",
      "336920645": "Option -ts accepts several tablespace names only if used after <database>",
      "336920646": "Tablespace @1 not found",
      "336920647": "Option -ts got a too long tablespace name @1",
      "336920648": "Found ambiguity between the object name and the database name for option -@1",
      "336986113": "Wrong value for access mode",
      "336986114": "Wrong value for write mode",
      "336986115": "Wrong value for reserve space",
      "336986116": "Unknown tag (@1) in info_svr_db_info block after isc_svc_query()",
      "336986117": "Unknown tag (@1) in isc_svc_query() results",
      "336986118": 'Unknown switch "@1"',
      "336986119": "Service Manager Version",
      "336986120": "Server version",
      "336986121": "Server implementation",
      "336986122": "Path to firebird.msg",
      "336986123": "Server root",
      "336986124": "Path to lock files",
      "336986125": "Security database",
      "336986126": "Databases",
      "336986127": "   Database in use",
      "336986128": "   Number of attachments",
      "336986129": "   Number of databases",
      "336986130": "Information truncated",
      "336986131": "Usage: fbsvcmgr manager-name switches...",
      "336986132": "Manager-name should be service_mgr, may be prefixed with host name",
      "336986133": "According to common rules (host:service_mgr, \\\\host\\service_mgr).",
      "336986134": "Switches exactly match SPB tags, used in abbreviated form.",
      "336986135": "Remove isc_, spb_ and svc_ parts of tag and you will get the switch.",
      "336986136": "For example: isc_action_svc_backup is specified as action_backup,",
      "336986137": "             isc_spb_dbname => dbname,",
      "336986138": "             isc_info_svc_implementation => info_implementation,",
      "336986139": "             isc_spb_prp_db_online => prp_db_online and so on.",
      "336986140": "You may specify single action or multiple info items when calling fbsvcmgr once.",
      "336986141": "Full command line samples:",
      "336986142": "Fbsvcmgr service_mgr user sysdba password masterkey action_db_stats dbname employee sts_hdr_pages",
      "336986143": "  (will list header info in database employee on local machine)",
      "336986144": "Fbsvcmgr yourserver:service_mgr user sysdba password masterkey info_server_version info_svr_db_info",
      "336986145": "  (will show firebird version and databases usage on yourserver)",
      "336986146": "Transaction in limbo",
      "336986147": "Multidatabase transaction in limbo",
      "336986148": "Host Site",
      "336986149": "Transaction",
      "336986150": "Has been prepared",
      "336986151": "Has been committed",
      "336986152": "Has been rolled back",
      "336986153": "Is not available",
      "336986154": "Remote Site",
      "336986155": "Database Path",
      "336986156": "Automated recovery would commit this transaction",
      "336986157": "Automated recovery would rollback this transaction",
      "336986158": "No idea should it be commited or rolled back",
      "336986159": "Wrong value for shutdown mode",
      "336986160": "Could not open file @1",
      "336986161": "Could not read file @1",
      "336986162": "Empty file @1",
      "336986163": "Firebird Services Manager version @1",
      "336986164": "Invalid or missing parameter for switch @1",
      "336986165": "To get full list of known services run with -? switch",
      "336986166": "Attaching to services manager:",
      "336986167": "Information requests:",
      "336986168": "Actions:",
      "336986169": "Server capabilities:",
      "336986170": "Unknown tag (@1) in isc_info_svc_limbo_trans block after isc_svc_query()",
      "336986171": "Unknown tag (@1) in isc_spb_tra_state block after isc_svc_query()",
      "336986172": "Unknown tag (@1) in isc_spb_tra_advise block after isc_svc_query()",
      "336986173": "Wrong value for replica mode",
      "337051649": "Switches trusted_user and trusted_role are not supported from command line",
      "337117185": "ERROR: ",
      "337117186": "Physical Backup Manager    Copyright (C) 2004 Firebird development team",
      "337117187": "  Original idea is of Sean Leyne <sean@@broadviewsoftware.com>",
      "337117188": "  Designed and implemented by Nickolay Samofatov <skidder@@bssys.com>",
      "337117189": "  This work was funded through a grant from BroadView Software, Inc.\\n",
      "337117190": "Usage: nbackup <options>",
      "337117191": "Exclusive options are:",
      "337117192": "  -L(OCK) <database>                     Lock database for filesystem copy",
      "337117193": "  -UN(LOCK) <database>                   Unlock previously locked database",
      "337117194": "  -F(IXUP) <database>                    Fixup database after filesystem copy",
      "337117195": "  -B(ACKUP) <level>|<GUID> <db> [<file>] Create incremental backup",
      "337117196": "  -R(ESTORE) <db> [<file0> [<file1>...]] Restore incremental backup",
      "337117197": "  -U(SER) <user>                         User name",
      "337117198": "  -P(ASSWORD) <password>                 Password",
      "337117199": "  -FETCH_PASSWORD <file>                 Fetch password from file",
      "337117200": "  -NOD(BTRIGGERS)                        Do not run database triggers",
      "337117201": "  -S(IZE)                                Print database size in pages after lock",
      "337117202": "  -Z                                     Print program version",
      "337117203": "Notes:",
      "337117204": "  <database> may specify database alias.",
      "337117205": "  Incremental backups of multi-file databases are not supported yet.",
      "337117206": '  "stdout" may be used as a value of <filename> for -B option.',
      "337117207": 'PROBLEM ON "@1".',
      "337117208": "General options are:",
      "337117209": "Switches can be abbreviated to the unparenthesized characters",
      "337117210": "  Option -S(IZE) only is valid together with -L(OCK).",
      "337117211": "  For historical reasons, -N is equivalent to -UN(LOCK)",
      "337117212": "  and -T is equivalent to -NOD(BTRIGGERS).",
      "337117213": "Missing parameter for switch @1",
      "337117214": "Only one of -LOCK, -UNLOCK, -FIXUP, -BACKUP or -RESTORE should be specified",
      "337117215": "Unrecognized parameter @1",
      "337117216": "Unknown switch @1",
      "337117217": "Fetch password can't be used in service mode",
      "337117218": 'Error working with password file "@1"',
      "337117219": "Switch -SIZE can be used only with -LOCK",
      "337117220": "None of -LOCK, -UNLOCK, -FIXUP, -BACKUP or -RESTORE specified",
      "337117221": "Failure: ",
      "337117222": 'Enter name of the backup file of level @1 ("." - do not restore further):',
      "337117223": "IO error reading file: @1",
      "337117224": "IO error writing file: @1",
      "337117225": "IO error seeking file: @1",
      "337117226": "Error opening database file: @1",
      "337117227": "Error in posix_fadvise(@1) for database @2",
      "337117228": "Error creating database file: @1",
      "337117229": "Error opening backup file: @1",
      "337117230": "Error creating backup file: @1",
      "337117231": "Unexpected end of database file @1",
      "337117232": "Database @1 is not in state (@2) to be safely fixed up",
      "337117233": "Database error",
      "337117234": "Username or password is too long",
      "337117235": 'Cannot find record for database "@1" backup level @2 in the backup history',
      "337117236": "Internal error. History query returned null SCN or GUID",
      "337117237": 'Unexpected end of file when reading header of database file "@1" (stage @2)',
      "337117238": "Internal error. Database file is not locked. Flags are @1",
      "337117239": "Internal error. Cannot get backup guid clumplet",
      "337117240": "Internal error. Database page @1 had been changed during backup (page SCN=@2, backup SCN=@3)",
      "337117241": "Database file size is not a multiple of page size",
      "337117242": "Level 0 backup is not restored",
      "337117243": "Unexpected end of file when reading header of backup file: @1",
      "337117244": "Invalid incremental backup file: @1",
      "337117245": "Unsupported version @1 of incremental backup file: @2",
      "337117246": "Invalid level @1 of incremental backup file: @2, expected @3",
      "337117247": "Wrong order of backup files or invalid incremental backup file detected, file: @1",
      "337117248": "Unexpected end of backup file: @1",
      "337117249": "Error creating database file: @1 via copying from: @2",
      "337117250": "Unexpected end of file when reading header of restored database file (stage @1)",
      "337117251": "Cannot get backup guid clumplet from L0 backup",
      "337117252": "Physical Backup Manager version @1",
      "337117253": 'Enter name of the backup file of level @1 ("." - do not restore further):',
      "337117254": "  -D(IRECT) <ON | OFF>                   Use or not direct I/O when backing up database",
      "337117255": "Wrong parameter @1 for switch -D, need ON or OFF",
      "337117256": "Special options are:",
      "337117257": "Terminated due to user request",
      "337117258": "  -DE(COMPRESS) <command>                Command to extract archives during restore",
      "337117259": "Too complex decompress command (> @1 arguments)",
      "337117260": "  -RO(LE) <role>                         SQL role name",
      "337117261": 'Cannot find record for database "@1" backup GUID @2 in the backup history',
      "337117262": "  -I(NPLACE)                             Restore incremental backup(s) to existing database",
      "337117263": "  -INPLACE option could corrupt the database that has changed since previous restore.",
      "337117264": "  -SEQ(UENCE)                            Preserve original replication sequence",
      "337117265": "Switch -SEQ(UENCE) can be used only with -FIXUP or -RESTORE",
      "337117266": "  -CLEAN_HIST(ORY)                       Clean old records from backup history",
      "337117267": "  -K(EEP) <N> <(R)OWS | (D)AYS>          How many recent rows (or days back from today) should be kept in the history",
      "337117268": "Wrong parameter value for switch @1",
      "337117269": "Switch -CLEAN_HISTORY can be used only with -BACKUP",
      "337117270": "-KEEP can be used only with -CLEAN_HISTORY",
      "337117271": "-KEEP is required with -CLEAN_HISTORY",
      "337117272": "-KEEP can be used one time only",
      "337117273": 'Enter name of the incremental backup file ("." - do not restore further):',
      "337117274": "No backup file provided for incremental restore",
      "337182721": "Firebird Trace Manager version @1",
      "337182722": "ERROR: ",
      "337182723": "Firebird Trace Manager.",
      "337182724": "Usage: fbtracemgr <action> [<parameters>]",
      "337182725": "Actions:",
      "337182726": "  -STA[RT]                              Start trace session",
      "337182727": "  -STO[P]                               Stop trace session",
      "337182728": "  -SU[SPEND]                            Suspend trace session",
      "337182729": "  -R[ESUME]                             Resume trace session",
      "337182730": "  -L[IST]                               List existing trace sessions",
      "337182731": "  -Z                                    Show program version",
      "337182732": "Action parameters:",
      "337182733": "  -N[AME]    <string>                   Session name",
      "337182734": "  -I[D]      <number>                   Session ID",
      "337182735": "  -C[ONFIG]  <string>                   Trace configuration file name",
      "337182736": "Connection parameters:",
      "337182737": "  -SE[RVICE]  <string>                  Service name",
      "337182738": "  -U[SER]     <string>                  User name",
      "337182739": "  -P[ASSWORD] <string>                  Password",
      "337182740": "  -FE[TCH]    <string>                  Fetch password from file",
      "337182741": "  -T[RUSTED]                            Force trusted authentication",
      "337182742": "Examples:",
      "337182743": "  fbtracemgr -SE remote_host:service_mgr -USER SYSDBA -PASS masterkey -LIST",
      "337182744": "  fbtracemgr -SE service_mgr -START -NAME my_trace -CONFIG my_cfg.txt",
      "337182745": "  fbtracemgr -SE service_mgr -SUSPEND -ID 2",
      "337182746": "  fbtracemgr -SE service_mgr -RESUME -ID 2",
      "337182747": "  fbtracemgr -SE service_mgr -STOP -ID 4",
      "337182748": "Notes:",
      "337182749": "  Press CTRL+C to stop interactive trace session",
      "337182750": 'Conflicting actions "@1" and "@2" found',
      "337182751": "Action switch not found",
      "337182752": 'Switch "@1" must be set only once',
      "337182753": 'Value for switch "@1" is missing',
      "337182754": 'Invalid value ("@1") for switch "@2"',
      "337182755": 'Unknown switch "@1" encountered',
      "337182756": 'Switch "@1" can be used by service only',
      "337182757": 'Switch "@1" can be used by interactive user only',
      "337182758": 'Mandatory parameter "@1" for switch "@2" is missing',
      "337182759": 'Parameter "@1" is incompatible with action "@2"',
      "337182760": 'Mandatory switch "@1" is missing',
      "337182761": "  -P[LUGINS]  <string list>             Plugins list for use with trace session; valid list separators: <tab>, <comma>, <semicolon>",
      "337182762": "  fbtracemgr -SE service_mgr -START -NAME my_trace -CONFIG my_cfg.txt -PLUGINS fbtrace,custom_plugin"
    };
  }
});

// node_modules/node-firebird/lib/time-zones.js
var require_time_zones = __commonJS({
  "node_modules/node-firebird/lib/time-zones.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.zoneIdOffset = zoneIdOffset;
    exports2.offsetText = offsetText;
    exports2.zoneIdName = zoneIdName;
    var TZID_GMT = 65535;
    var TZID_OFFSET_BASE = 24 * 60 - 1;
    var MAX_OFFSET_MINUTES = 14 * 60;
    var REGIONS = [
      "GMT",
      "ACT",
      "AET",
      "AGT",
      "ART",
      "AST",
      "Africa/Abidjan",
      "Africa/Accra",
      "Africa/Addis_Ababa",
      "Africa/Algiers",
      "Africa/Asmara",
      "Africa/Asmera",
      "Africa/Bamako",
      "Africa/Bangui",
      "Africa/Banjul",
      "Africa/Bissau",
      "Africa/Blantyre",
      "Africa/Brazzaville",
      "Africa/Bujumbura",
      "Africa/Cairo",
      "Africa/Casablanca",
      "Africa/Ceuta",
      "Africa/Conakry",
      "Africa/Dakar",
      "Africa/Dar_es_Salaam",
      "Africa/Djibouti",
      "Africa/Douala",
      "Africa/El_Aaiun",
      "Africa/Freetown",
      "Africa/Gaborone",
      "Africa/Harare",
      "Africa/Johannesburg",
      "Africa/Juba",
      "Africa/Kampala",
      "Africa/Khartoum",
      "Africa/Kigali",
      "Africa/Kinshasa",
      "Africa/Lagos",
      "Africa/Libreville",
      "Africa/Lome",
      "Africa/Luanda",
      "Africa/Lubumbashi",
      "Africa/Lusaka",
      "Africa/Malabo",
      "Africa/Maputo",
      "Africa/Maseru",
      "Africa/Mbabane",
      "Africa/Mogadishu",
      "Africa/Monrovia",
      "Africa/Nairobi",
      "Africa/Ndjamena",
      "Africa/Niamey",
      "Africa/Nouakchott",
      "Africa/Ouagadougou",
      "Africa/Porto-Novo",
      "Africa/Sao_Tome",
      "Africa/Timbuktu",
      "Africa/Tripoli",
      "Africa/Tunis",
      "Africa/Windhoek",
      "America/Adak",
      "America/Anchorage",
      "America/Anguilla",
      "America/Antigua",
      "America/Araguaina",
      "America/Argentina/Buenos_Aires",
      "America/Argentina/Catamarca",
      "America/Argentina/ComodRivadavia",
      "America/Argentina/Cordoba",
      "America/Argentina/Jujuy",
      "America/Argentina/La_Rioja",
      "America/Argentina/Mendoza",
      "America/Argentina/Rio_Gallegos",
      "America/Argentina/Salta",
      "America/Argentina/San_Juan",
      "America/Argentina/San_Luis",
      "America/Argentina/Tucuman",
      "America/Argentina/Ushuaia",
      "America/Aruba",
      "America/Asuncion",
      "America/Atikokan",
      "America/Atka",
      "America/Bahia",
      "America/Bahia_Banderas",
      "America/Barbados",
      "America/Belem",
      "America/Belize",
      "America/Blanc-Sablon",
      "America/Boa_Vista",
      "America/Bogota",
      "America/Boise",
      "America/Buenos_Aires",
      "America/Cambridge_Bay",
      "America/Campo_Grande",
      "America/Cancun",
      "America/Caracas",
      "America/Catamarca",
      "America/Cayenne",
      "America/Cayman",
      "America/Chicago",
      "America/Chihuahua",
      "America/Coral_Harbour",
      "America/Cordoba",
      "America/Costa_Rica",
      "America/Creston",
      "America/Cuiaba",
      "America/Curacao",
      "America/Danmarkshavn",
      "America/Dawson",
      "America/Dawson_Creek",
      "America/Denver",
      "America/Detroit",
      "America/Dominica",
      "America/Edmonton",
      "America/Eirunepe",
      "America/El_Salvador",
      "America/Ensenada",
      "America/Fort_Nelson",
      "America/Fort_Wayne",
      "America/Fortaleza",
      "America/Glace_Bay",
      "America/Godthab",
      "America/Goose_Bay",
      "America/Grand_Turk",
      "America/Grenada",
      "America/Guadeloupe",
      "America/Guatemala",
      "America/Guayaquil",
      "America/Guyana",
      "America/Halifax",
      "America/Havana",
      "America/Hermosillo",
      "America/Indiana/Indianapolis",
      "America/Indiana/Knox",
      "America/Indiana/Marengo",
      "America/Indiana/Petersburg",
      "America/Indiana/Tell_City",
      "America/Indiana/Vevay",
      "America/Indiana/Vincennes",
      "America/Indiana/Winamac",
      "America/Indianapolis",
      "America/Inuvik",
      "America/Iqaluit",
      "America/Jamaica",
      "America/Jujuy",
      "America/Juneau",
      "America/Kentucky/Louisville",
      "America/Kentucky/Monticello",
      "America/Knox_IN",
      "America/Kralendijk",
      "America/La_Paz",
      "America/Lima",
      "America/Los_Angeles",
      "America/Louisville",
      "America/Lower_Princes",
      "America/Maceio",
      "America/Managua",
      "America/Manaus",
      "America/Marigot",
      "America/Martinique",
      "America/Matamoros",
      "America/Mazatlan",
      "America/Mendoza",
      "America/Menominee",
      "America/Merida",
      "America/Metlakatla",
      "America/Mexico_City",
      "America/Miquelon",
      "America/Moncton",
      "America/Monterrey",
      "America/Montevideo",
      "America/Montreal",
      "America/Montserrat",
      "America/Nassau",
      "America/New_York",
      "America/Nipigon",
      "America/Nome",
      "America/Noronha",
      "America/North_Dakota/Beulah",
      "America/North_Dakota/Center",
      "America/North_Dakota/New_Salem",
      "America/Ojinaga",
      "America/Panama",
      "America/Pangnirtung",
      "America/Paramaribo",
      "America/Phoenix",
      "America/Port-au-Prince",
      "America/Port_of_Spain",
      "America/Porto_Acre",
      "America/Porto_Velho",
      "America/Puerto_Rico",
      "America/Punta_Arenas",
      "America/Rainy_River",
      "America/Rankin_Inlet",
      "America/Recife",
      "America/Regina",
      "America/Resolute",
      "America/Rio_Branco",
      "America/Rosario",
      "America/Santa_Isabel",
      "America/Santarem",
      "America/Santiago",
      "America/Santo_Domingo",
      "America/Sao_Paulo",
      "America/Scoresbysund",
      "America/Shiprock",
      "America/Sitka",
      "America/St_Barthelemy",
      "America/St_Johns",
      "America/St_Kitts",
      "America/St_Lucia",
      "America/St_Thomas",
      "America/St_Vincent",
      "America/Swift_Current",
      "America/Tegucigalpa",
      "America/Thule",
      "America/Thunder_Bay",
      "America/Tijuana",
      "America/Toronto",
      "America/Tortola",
      "America/Vancouver",
      "America/Virgin",
      "America/Whitehorse",
      "America/Winnipeg",
      "America/Yakutat",
      "America/Yellowknife",
      "Antarctica/Casey",
      "Antarctica/Davis",
      "Antarctica/DumontDUrville",
      "Antarctica/Macquarie",
      "Antarctica/Mawson",
      "Antarctica/McMurdo",
      "Antarctica/Palmer",
      "Antarctica/Rothera",
      "Antarctica/South_Pole",
      "Antarctica/Syowa",
      "Antarctica/Troll",
      "Antarctica/Vostok",
      "Arctic/Longyearbyen",
      "Asia/Aden",
      "Asia/Almaty",
      "Asia/Amman",
      "Asia/Anadyr",
      "Asia/Aqtau",
      "Asia/Aqtobe",
      "Asia/Ashgabat",
      "Asia/Ashkhabad",
      "Asia/Atyrau",
      "Asia/Baghdad",
      "Asia/Bahrain",
      "Asia/Baku",
      "Asia/Bangkok",
      "Asia/Barnaul",
      "Asia/Beirut",
      "Asia/Bishkek",
      "Asia/Brunei",
      "Asia/Calcutta",
      "Asia/Chita",
      "Asia/Choibalsan",
      "Asia/Chongqing",
      "Asia/Chungking",
      "Asia/Colombo",
      "Asia/Dacca",
      "Asia/Damascus",
      "Asia/Dhaka",
      "Asia/Dili",
      "Asia/Dubai",
      "Asia/Dushanbe",
      "Asia/Famagusta",
      "Asia/Gaza",
      "Asia/Harbin",
      "Asia/Hebron",
      "Asia/Ho_Chi_Minh",
      "Asia/Hong_Kong",
      "Asia/Hovd",
      "Asia/Irkutsk",
      "Asia/Istanbul",
      "Asia/Jakarta",
      "Asia/Jayapura",
      "Asia/Jerusalem",
      "Asia/Kabul",
      "Asia/Kamchatka",
      "Asia/Karachi",
      "Asia/Kashgar",
      "Asia/Kathmandu",
      "Asia/Katmandu",
      "Asia/Khandyga",
      "Asia/Kolkata",
      "Asia/Krasnoyarsk",
      "Asia/Kuala_Lumpur",
      "Asia/Kuching",
      "Asia/Kuwait",
      "Asia/Macao",
      "Asia/Macau",
      "Asia/Magadan",
      "Asia/Makassar",
      "Asia/Manila",
      "Asia/Muscat",
      "Asia/Nicosia",
      "Asia/Novokuznetsk",
      "Asia/Novosibirsk",
      "Asia/Omsk",
      "Asia/Oral",
      "Asia/Phnom_Penh",
      "Asia/Pontianak",
      "Asia/Pyongyang",
      "Asia/Qatar",
      "Asia/Qyzylorda",
      "Asia/Rangoon",
      "Asia/Riyadh",
      "Asia/Saigon",
      "Asia/Sakhalin",
      "Asia/Samarkand",
      "Asia/Seoul",
      "Asia/Shanghai",
      "Asia/Singapore",
      "Asia/Srednekolymsk",
      "Asia/Taipei",
      "Asia/Tashkent",
      "Asia/Tbilisi",
      "Asia/Tehran",
      "Asia/Tel_Aviv",
      "Asia/Thimbu",
      "Asia/Thimphu",
      "Asia/Tokyo",
      "Asia/Tomsk",
      "Asia/Ujung_Pandang",
      "Asia/Ulaanbaatar",
      "Asia/Ulan_Bator",
      "Asia/Urumqi",
      "Asia/Ust-Nera",
      "Asia/Vientiane",
      "Asia/Vladivostok",
      "Asia/Yakutsk",
      "Asia/Yangon",
      "Asia/Yekaterinburg",
      "Asia/Yerevan",
      "Atlantic/Azores",
      "Atlantic/Bermuda",
      "Atlantic/Canary",
      "Atlantic/Cape_Verde",
      "Atlantic/Faeroe",
      "Atlantic/Faroe",
      "Atlantic/Jan_Mayen",
      "Atlantic/Madeira",
      "Atlantic/Reykjavik",
      "Atlantic/South_Georgia",
      "Atlantic/St_Helena",
      "Atlantic/Stanley",
      "Australia/ACT",
      "Australia/Adelaide",
      "Australia/Brisbane",
      "Australia/Broken_Hill",
      "Australia/Canberra",
      "Australia/Currie",
      "Australia/Darwin",
      "Australia/Eucla",
      "Australia/Hobart",
      "Australia/LHI",
      "Australia/Lindeman",
      "Australia/Lord_Howe",
      "Australia/Melbourne",
      "Australia/NSW",
      "Australia/North",
      "Australia/Perth",
      "Australia/Queensland",
      "Australia/South",
      "Australia/Sydney",
      "Australia/Tasmania",
      "Australia/Victoria",
      "Australia/West",
      "Australia/Yancowinna",
      "BET",
      "BST",
      "Brazil/Acre",
      "Brazil/DeNoronha",
      "Brazil/East",
      "Brazil/West",
      "CAT",
      "CET",
      "CNT",
      "CST",
      "CST6CDT",
      "CTT",
      "Canada/Atlantic",
      "Canada/Central",
      "Canada/East-Saskatchewan",
      "Canada/Eastern",
      "Canada/Mountain",
      "Canada/Newfoundland",
      "Canada/Pacific",
      "Canada/Saskatchewan",
      "Canada/Yukon",
      "Chile/Continental",
      "Chile/EasterIsland",
      "Cuba",
      "EAT",
      "ECT",
      "EET",
      "EST",
      "EST5EDT",
      "Egypt",
      "Eire",
      "Etc/GMT",
      "Etc/GMT+0",
      "Etc/GMT+1",
      "Etc/GMT+10",
      "Etc/GMT+11",
      "Etc/GMT+12",
      "Etc/GMT+2",
      "Etc/GMT+3",
      "Etc/GMT+4",
      "Etc/GMT+5",
      "Etc/GMT+6",
      "Etc/GMT+7",
      "Etc/GMT+8",
      "Etc/GMT+9",
      "Etc/GMT-0",
      "Etc/GMT-1",
      "Etc/GMT-10",
      "Etc/GMT-11",
      "Etc/GMT-12",
      "Etc/GMT-13",
      "Etc/GMT-14",
      "Etc/GMT-2",
      "Etc/GMT-3",
      "Etc/GMT-4",
      "Etc/GMT-5",
      "Etc/GMT-6",
      "Etc/GMT-7",
      "Etc/GMT-8",
      "Etc/GMT-9",
      "Etc/GMT0",
      "Etc/Greenwich",
      "Etc/UCT",
      "Etc/UTC",
      "Etc/Universal",
      "Etc/Zulu",
      "Europe/Amsterdam",
      "Europe/Andorra",
      "Europe/Astrakhan",
      "Europe/Athens",
      "Europe/Belfast",
      "Europe/Belgrade",
      "Europe/Berlin",
      "Europe/Bratislava",
      "Europe/Brussels",
      "Europe/Bucharest",
      "Europe/Budapest",
      "Europe/Busingen",
      "Europe/Chisinau",
      "Europe/Copenhagen",
      "Europe/Dublin",
      "Europe/Gibraltar",
      "Europe/Guernsey",
      "Europe/Helsinki",
      "Europe/Isle_of_Man",
      "Europe/Istanbul",
      "Europe/Jersey",
      "Europe/Kaliningrad",
      "Europe/Kiev",
      "Europe/Kirov",
      "Europe/Lisbon",
      "Europe/Ljubljana",
      "Europe/London",
      "Europe/Luxembourg",
      "Europe/Madrid",
      "Europe/Malta",
      "Europe/Mariehamn",
      "Europe/Minsk",
      "Europe/Monaco",
      "Europe/Moscow",
      "Europe/Nicosia",
      "Europe/Oslo",
      "Europe/Paris",
      "Europe/Podgorica",
      "Europe/Prague",
      "Europe/Riga",
      "Europe/Rome",
      "Europe/Samara",
      "Europe/San_Marino",
      "Europe/Sarajevo",
      "Europe/Saratov",
      "Europe/Simferopol",
      "Europe/Skopje",
      "Europe/Sofia",
      "Europe/Stockholm",
      "Europe/Tallinn",
      "Europe/Tirane",
      "Europe/Tiraspol",
      "Europe/Ulyanovsk",
      "Europe/Uzhgorod",
      "Europe/Vaduz",
      "Europe/Vatican",
      "Europe/Vienna",
      "Europe/Vilnius",
      "Europe/Volgograd",
      "Europe/Warsaw",
      "Europe/Zagreb",
      "Europe/Zaporozhye",
      "Europe/Zurich",
      "Factory",
      "GB",
      "GB-Eire",
      "GMT+0",
      "GMT-0",
      "GMT0",
      "Greenwich",
      "HST",
      "Hongkong",
      "IET",
      "IST",
      "Iceland",
      "Indian/Antananarivo",
      "Indian/Chagos",
      "Indian/Christmas",
      "Indian/Cocos",
      "Indian/Comoro",
      "Indian/Kerguelen",
      "Indian/Mahe",
      "Indian/Maldives",
      "Indian/Mauritius",
      "Indian/Mayotte",
      "Indian/Reunion",
      "Iran",
      "Israel",
      "JST",
      "Jamaica",
      "Japan",
      "Kwajalein",
      "Libya",
      "MET",
      "MIT",
      "MST",
      "MST7MDT",
      "Mexico/BajaNorte",
      "Mexico/BajaSur",
      "Mexico/General",
      "NET",
      "NST",
      "NZ",
      "NZ-CHAT",
      "Navajo",
      "PLT",
      "PNT",
      "PRC",
      "PRT",
      "PST",
      "PST8PDT",
      "Pacific/Apia",
      "Pacific/Auckland",
      "Pacific/Bougainville",
      "Pacific/Chatham",
      "Pacific/Chuuk",
      "Pacific/Easter",
      "Pacific/Efate",
      "Pacific/Enderbury",
      "Pacific/Fakaofo",
      "Pacific/Fiji",
      "Pacific/Funafuti",
      "Pacific/Galapagos",
      "Pacific/Gambier",
      "Pacific/Guadalcanal",
      "Pacific/Guam",
      "Pacific/Honolulu",
      "Pacific/Johnston",
      "Pacific/Kiritimati",
      "Pacific/Kosrae",
      "Pacific/Kwajalein",
      "Pacific/Majuro",
      "Pacific/Marquesas",
      "Pacific/Midway",
      "Pacific/Nauru",
      "Pacific/Niue",
      "Pacific/Norfolk",
      "Pacific/Noumea",
      "Pacific/Pago_Pago",
      "Pacific/Palau",
      "Pacific/Pitcairn",
      "Pacific/Pohnpei",
      "Pacific/Ponape",
      "Pacific/Port_Moresby",
      "Pacific/Rarotonga",
      "Pacific/Saipan",
      "Pacific/Samoa",
      "Pacific/Tahiti",
      "Pacific/Tarawa",
      "Pacific/Tongatapu",
      "Pacific/Truk",
      "Pacific/Wake",
      "Pacific/Wallis",
      "Pacific/Yap",
      "Poland",
      "Portugal",
      "ROC",
      "ROK",
      "SST",
      "Singapore",
      "SystemV/AST4",
      "SystemV/AST4ADT",
      "SystemV/CST6",
      "SystemV/CST6CDT",
      "SystemV/EST5",
      "SystemV/EST5EDT",
      "SystemV/HST10",
      "SystemV/MST7",
      "SystemV/MST7MDT",
      "SystemV/PST8",
      "SystemV/PST8PDT",
      "SystemV/YST9",
      "SystemV/YST9YDT",
      "Turkey",
      "UCT",
      "US/Alaska",
      "US/Aleutian",
      "US/Arizona",
      "US/Central",
      "US/East-Indiana",
      "US/Eastern",
      "US/Hawaii",
      "US/Indiana-Starke",
      "US/Michigan",
      "US/Mountain",
      "US/Pacific",
      "US/Pacific-New",
      "US/Samoa",
      "UTC",
      "Universal",
      "VST",
      "W-SU",
      "WET",
      "Zulu",
      "America/Nuuk",
      "Asia/Qostanay",
      "Pacific/Kanton",
      "Europe/Kyiv",
      "America/Ciudad_Juarez",
      "America/Coyhaique"
    ];
    function zoneIdOffset(id) {
      const offset = id - TZID_OFFSET_BASE;
      return offset >= -MAX_OFFSET_MINUTES && offset <= MAX_OFFSET_MINUTES ? offset : null;
    }
    function offsetText(minutes) {
      const abs = Math.abs(minutes);
      return (minutes < 0 ? "-" : "+") + String(Math.floor(abs / 60)).padStart(2, "0") + ":" + String(abs % 60).padStart(2, "0");
    }
    function zoneIdName(id) {
      const offset = zoneIdOffset(id);
      if (offset !== null)
        return offsetText(offset);
      const index = TZID_GMT - id;
      return index >= 0 && index < REGIONS.length ? REGIONS[index] : null;
    }
  }
});

// node_modules/node-firebird/lib/temporal.js
var require_temporal = __commonJS({
  "node_modules/node-firebird/lib/temporal.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.temporalKind = temporalKind;
    exports2.isTemporalObject = isTemporalObject;
    exports2.wallFields = wallFields;
    exports2.checkTemporalTarget = checkTemporalTarget;
    exports2.temporalText = temporalText;
    exports2.utcParts = utcParts;
    exports2.wallDate = wallDate;
    exports2.wantsTemporal = wantsTemporal;
    exports2.temporalUnavailable = temporalUnavailable;
    exports2.requireTemporal = requireTemporal;
    exports2.toPlainDate = toPlainDate;
    exports2.toPlainTime = toPlainTime;
    exports2.toPlainDateTime = toPlainDateTime;
    exports2.partsToEpochNs = partsToEpochNs;
    exports2.toZonedDateTime = toZonedDateTime;
    exports2.zonedTimeText = zonedTimeText;
    var time_zones_1 = require_time_zones();
    var KINDS = {
      "Temporal.PlainDate": "PlainDate",
      "Temporal.PlainTime": "PlainTime",
      "Temporal.PlainDateTime": "PlainDateTime",
      "Temporal.Instant": "Instant",
      "Temporal.ZonedDateTime": "ZonedDateTime"
    };
    function temporalKind(value) {
      if (value === null || typeof value !== "object")
        return null;
      const tag = value[Symbol.toStringTag];
      return typeof tag === "string" ? KINDS[tag] || null : null;
    }
    function isTemporalObject(value) {
      if (value === null || typeof value !== "object")
        return false;
      const tag = value[Symbol.toStringTag];
      return typeof tag === "string" && tag.startsWith("Temporal.");
    }
    function localTimeZone() {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    }
    function wallFields(value, kind) {
      const v = kind === "Instant" ? value.toZonedDateTimeISO(localTimeZone()) : value;
      const out = {};
      if (kind !== "PlainTime") {
        out.year = v.year;
        out.month = v.month;
        out.day = v.day;
      }
      if (kind !== "PlainDate") {
        out.hour = v.hour;
        out.minute = v.minute;
        out.second = v.second;
        out.millisecond = v.millisecond;
        out.ticks = v.millisecond * 10 + Math.floor(v.microsecond / 100);
      }
      return out;
    }
    function pad(n, width = 2) {
      const s = String(Math.abs(n)).padStart(width, "0");
      return n < 0 ? "-" + s : s;
    }
    function dateText(f) {
      return pad(f.year, 4) + "-" + pad(f.month) + "-" + pad(f.day);
    }
    function timeText(f) {
      return pad(f.hour) + ":" + pad(f.minute) + ":" + pad(f.second) + "." + pad(f.ticks, 4);
    }
    function utcFields(value) {
      return wallFields(value.toZonedDateTimeISO("UTC"), "ZonedDateTime");
    }
    function refuse(kind, target) {
      throw new TypeError("Temporal." + kind + " cannot be sent as a " + target.replace("_TZ", " WITH TIME ZONE") + " parameter");
    }
    function checkTemporalTarget(kind, target) {
      if (kind === "PlainTime" && (target === "DATE" || target === "TIMESTAMP" || target === "TIMESTAMP_TZ"))
        refuse(kind, target);
      if (kind === "PlainDate" && (target === "TIME" || target === "TIME_TZ"))
        refuse(kind, target);
    }
    function temporalText(value, kind, target) {
      checkTemporalTarget(kind, target);
      if (target === "OTHER")
        return value.toString();
      if (target === "TIME_TZ" || target === "TIMESTAMP_TZ") {
        let f2;
        let zone = "";
        if (kind === "Instant") {
          f2 = utcFields(value);
          zone = " UTC";
        } else if (kind === "ZonedDateTime") {
          f2 = wallFields(value, kind);
          zone = " " + value.timeZoneId;
        } else {
          f2 = wallFields(value, kind);
        }
        if (target === "TIME_TZ")
          return timeText(f2) + zone;
        return dateText(f2) + (f2.hour === void 0 ? "" : " " + timeText(f2)) + zone;
      }
      const f = wallFields(value, kind);
      if (target === "DATE")
        return dateText(f);
      if (target === "TIME")
        return timeText(f);
      return dateText(f) + " " + (f.hour === void 0 ? "00:00:00.0000" : timeText(f));
    }
    function utcParts(value) {
      const ns = value.epochNanoseconds;
      const tick = 100000n;
      const ticksPerDay = 864000000n;
      let ticks = ns / tick;
      if (ns < 0n && ns % tick !== 0n)
        ticks -= 1n;
      let days = ticks / ticksPerDay;
      let rest = ticks % ticksPerDay;
      if (rest < 0n) {
        rest += ticksPerDay;
        days -= 1n;
      }
      return { date: 40587 + Number(days), time: Number(rest) };
    }
    function wallDate(value, kind) {
      const f = wallFields(value, kind);
      const d = /* @__PURE__ */ new Date(0);
      if (f.year !== void 0)
        d.setFullYear(f.year, f.month - 1, f.day);
      else
        d.setFullYear(1970, 0, 1);
      d.setHours(f.hour || 0, f.minute || 0, f.second || 0, f.millisecond || 0);
      return d;
    }
    function wantsTemporal(options) {
      return Boolean(options && options.temporal === true);
    }
    function temporalUnavailable(options) {
      if (!wantsTemporal(options) || globalThis.Temporal)
        return null;
      return new Error(TEMPORAL_MISSING);
    }
    var TEMPORAL_MISSING = "The temporal option needs Temporal: Node.js 26 or later, or a polyfill installed as globalThis.Temporal";
    function requireTemporal() {
      const T = globalThis.Temporal;
      if (!T) {
        throw new Error(TEMPORAL_MISSING);
      }
      return T;
    }
    function fractionFields(ticks) {
      return { millisecond: Math.floor(ticks / 10), microsecond: ticks % 10 * 100 };
    }
    function toPlainDate(year, month, day) {
      return new (requireTemporal()).PlainDate(year, month, day);
    }
    function toPlainTime(hour, minute, second, ticks) {
      const f = fractionFields(ticks);
      return new (requireTemporal()).PlainTime(hour, minute, second, f.millisecond, f.microsecond);
    }
    function toPlainDateTime(year, month, day, hour, minute, second, ticks) {
      const f = fractionFields(ticks);
      return new (requireTemporal()).PlainDateTime(year, month, day, hour, minute, second, f.millisecond, f.microsecond);
    }
    var NS_PER_TICK = 100000n;
    var TICKS_PER_DAY = 864e6;
    function partsToEpochNs(date, time) {
      return (BigInt(date - 40587) * BigInt(TICKS_PER_DAY) + BigInt(time)) * NS_PER_TICK;
    }
    function toZonedDateTime(epochNs, zone, offsetMinutes) {
      const instant = requireTemporal().Instant.fromEpochNanoseconds(epochNs);
      if (zone) {
        try {
          return instant.toZonedDateTimeISO(zone);
        } catch {
        }
      }
      return instant.toZonedDateTimeISO(offsetMinutes == null ? "UTC" : (0, time_zones_1.offsetText)(offsetMinutes));
    }
    function baseDateOffset(zone) {
      try {
        const zdt = requireTemporal().Instant.fromEpochMilliseconds(Date.UTC(2020, 0, 1)).toZonedDateTimeISO(zone);
        return Math.round(zdt.offsetNanoseconds / 6e10);
      } catch {
        return 0;
      }
    }
    function zonedTimeText(utcTicks, zone, offsetMinutes) {
      const offset = offsetMinutes == null ? baseDateOffset(zone) : offsetMinutes;
      let wall = (utcTicks + offset * 6e5) % TICKS_PER_DAY;
      if (wall < 0)
        wall += TICKS_PER_DAY;
      const totalSeconds = Math.floor(wall / 1e4);
      return pad(Math.floor(totalSeconds / 3600)) + ":" + pad(Math.floor(totalSeconds / 60) % 60) + ":" + pad(totalSeconds % 60) + "." + pad(wall % 1e4, 4) + " " + zone;
    }
  }
});

// node_modules/node-firebird/lib/utils.js
var require_utils = __commonJS({
  "node_modules/node-firebird/lib/utils.js"(exports2) {
    "use strict";
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.escape = exports2.lookupMessages = exports2.hasMessage = exports2.batchResultToError = exports2.parseDate = void 0;
    exports2.resolveEventHost = resolveEventHost;
    exports2.noop = noop;
    exports2.wireOnlyTransactionOptions = wireOnlyTransactionOptions;
    exports2.buildSchemaSearchPath = buildSchemaSearchPath;
    exports2.resetSessionByQuery = resetSessionByQuery;
    var firebird_msg_json_1 = __importDefault(require_firebird_msg());
    var temporal_1 = require_temporal();
    var const_1 = __importDefault(require_const());
    var MessagesError = firebird_msg_json_1.default;
    function resolveEventHost(options, advertisedHost) {
      if (options.eventHost)
        return options.eventHost;
      if (advertisedHost === "0.0.0.0" || advertisedHost === "::")
        return options.host || const_1.default.DEFAULT_HOST;
      return advertisedHost;
    }
    var parseDate = (str) => {
      const self = str.trim();
      const arr = self.indexOf(" ") === -1 ? self.split("T") : self.split(" ");
      let index = arr[0].indexOf(":");
      const length = arr[0].length;
      if (index !== -1) {
        const tmp = arr[1];
        arr[1] = arr[0];
        arr[0] = tmp;
      }
      if (arr[0] === void 0) {
        arr[0] = "";
      }
      const noTime = arr[1] === void 0 || arr[1].length === 0;
      for (let i = 0; i < length; i++) {
        const c = arr[0].charCodeAt(i);
        if (c > 47 && c < 58) {
          continue;
        }
        if (c === 45 || c === 46) {
          continue;
        }
        if (noTime) {
          return new Date(self);
        }
      }
      if (arr[1] === void 0) {
        arr[1] = "00:00:00";
      }
      const firstDay = arr[0].indexOf("-") === -1;
      const date = (arr[0] || "").split(firstDay ? "." : "-");
      const time = (arr[1] || "").split(":");
      if (date.length < 4 && time.length < 2) {
        return new Date(self);
      }
      index = (time[2] || "").indexOf(".");
      if (index !== -1) {
        const frac = time[2].substring(index + 1).replace(/\D.*$/, "");
        time[3] = frac ? frac.padEnd(3, "0").slice(0, 3) : "0";
        time[2] = time[2].substring(0, index);
      } else {
        time[3] = "0";
      }
      const parsed = [
        parseInt(date[firstDay ? 2 : 0], 10),
        // year
        parseInt(date[1], 10),
        // month
        parseInt(date[firstDay ? 0 : 2], 10),
        // day
        parseInt(time[0], 10),
        // hours
        parseInt(time[1], 10),
        // minutes
        parseInt(time[2], 10),
        // seconds
        parseInt(time[3], 10)
        // miliseconds
      ];
      const def = /* @__PURE__ */ new Date();
      for (let i = 0; i < parsed.length; i++) {
        if (isNaN(parsed[i])) {
          parsed[i] = 0;
        }
        const value = parsed[i];
        if (value !== 0) {
          continue;
        }
        switch (i) {
          case 0:
            if (value <= 0) {
              parsed[i] = def.getFullYear();
            }
            break;
          case 1:
            if (value <= 0) {
              parsed[i] = def.getMonth() + 1;
            }
            break;
          case 2:
            if (value <= 0) {
              parsed[i] = def.getDate();
            }
            break;
        }
      }
      return new Date(parsed[0], parsed[1] - 1, parsed[2], parsed[3], parsed[4], parsed[5], parsed[6]);
    };
    exports2.parseDate = parseDate;
    var batchResultToError = (result) => {
      const first = result.errors.length ? result.errors[0] : null;
      const err = first ? first.error : new Error("Batch failed for record(s) " + result.errorRecordNumbers.join(", "));
      err.batchCompletion = result;
      return err;
    };
    exports2.batchResultToError = batchResultToError;
    var hasMessage = (gdscode) => MessagesError[gdscode] !== void 0;
    exports2.hasMessage = hasMessage;
    var lookupMessages = (status) => {
      const messages = status.map((item) => {
        let text = MessagesError[item.gdscode];
        if (text === void 0) {
          return "Unknown error " + item.gdscode + (item.params !== void 0 && item.params.length ? ": " + item.params.join(", ") : "");
        }
        if (item.params !== void 0) {
          item.params.forEach((param, i) => {
            text = text.replace("@" + (i + 1), param);
          });
        }
        return text;
      });
      return messages.join(", ");
    };
    exports2.lookupMessages = lookupMessages;
    var escape = function(value, protocolVersion) {
      if (value === null || value === void 0)
        return "NULL";
      switch (typeof value) {
        case "boolean":
          if ((protocolVersion || const_1.default.PROTOCOL_VERSION13) >= const_1.default.PROTOCOL_VERSION13)
            return value ? "true" : "false";
          else
            return value ? "1" : "0";
        case "number":
          return value.toString();
        case "string":
          return "'" + value.replace(/'/g, "''") + "'";
      }
      if (value instanceof Date)
        return "'" + value.getFullYear() + "-" + (value.getMonth() + 1).toString().padStart(2, "0") + "-" + value.getDate().toString().padStart(2, "0") + " " + value.getHours().toString().padStart(2, "0") + ":" + value.getMinutes().toString().padStart(2, "0") + ":" + value.getSeconds().toString().padStart(2, "0") + "." + value.getMilliseconds().toString().padStart(3, "0") + "'";
      const kind = (0, temporal_1.temporalKind)(value);
      if (kind) {
        const target = kind === "Instant" || kind === "ZonedDateTime" ? "TIMESTAMP_TZ" : kind === "PlainDate" ? "DATE" : kind === "PlainTime" ? "TIME" : "TIMESTAMP";
        return "'" + (0, temporal_1.temporalText)(value, kind, target) + "'";
      }
      throw new Error("Escape supports only primitive values.");
    };
    exports2.escape = escape;
    function noop() {
    }
    function wireOnlyTransactionOptions(options) {
      if (!options || typeof options !== "object" || Array.isArray(options))
        return [];
      const o = options;
      const names = [];
      if (o.snapshotNumber != null)
        names.push("snapshotNumber");
      if (o.autoReleaseTempBlobId)
        names.push("autoReleaseTempBlobId");
      if (o.reserving && o.reserving.length)
        names.push("reserving");
      return names;
    }
    function buildSchemaSearchPath(options) {
      let list = [];
      if (options.searchPath) {
        list = Array.isArray(options.searchPath) ? options.searchPath.slice() : String(options.searchPath).split(",").map(function(s) {
          return s.trim();
        }).filter(Boolean);
      }
      const def = options.defaultSchema;
      if (def) {
        if (list.length === 0) {
          list = def === "PUBLIC" ? ["PUBLIC"] : [def, "PUBLIC"];
        } else {
          list = [def].concat(list.filter(function(s) {
            return s !== def;
          }));
        }
      }
      return list.length ? list.join(",") : null;
    }
    function resetSessionByQuery(db, callback) {
      if (db._noSessionReset) {
        if (callback)
          callback(void 0, false);
        return;
      }
      db.query("ALTER SESSION RESET", [], function(err) {
        if (err && (err.gdscode === 335544634 || /token unknown/i.test(String(err.message)))) {
          db._noSessionReset = true;
          if (callback)
            callback(void 0, false);
          return;
        }
        if (callback) {
          if (err)
            callback(err);
          else
            callback(void 0, true);
        }
      });
    }
  }
});

// node_modules/node-firebird/lib/wire/xsqlvar.js
var require_xsqlvar = __commonJS({
  "node_modules/node-firebird/lib/wire/xsqlvar.js"(exports2) {
    "use strict";
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.SQLParamBool = exports2.SQLParamTimeStampTz = exports2.SQLParamTimeTz = exports2.SQLParamDate = exports2.SQLParamQuad = exports2.ONE_DAY_OFFSET_BASE = exports2.UTC_TIME_ZONE_WIRE = exports2.UTC_TIME_ZONE_ID = exports2.SQLParamOctets = exports2.SQLParamBuffer = exports2.SQLParamString = exports2.SQLParamDouble = exports2.SQLParamDecFloat34 = exports2.SQLParamDecFloat16 = exports2.SQLParamInt128 = exports2.SQLParamInt64 = exports2.SQLParamInt = exports2.SQLVarBoolean = exports2.SQLVarTimeStampTzEx = exports2.SQLVarTimeStampTz = exports2.SQLVarTimeTzEx = exports2.SQLVarTimeTz = exports2.SQLVarTimeStamp = exports2.SQLVarTime = exports2.SQLVarDate = exports2.SQLVarDouble = exports2.SQLVarFloat = exports2.SQLVarDecFloat34 = exports2.SQLVarDecFloat16 = exports2.SQLVarInt128 = exports2.SQLVarInt64 = exports2.SQLVarShort = exports2.SQLVarInt = exports2.SQLVarArray = exports2.SQLVarBlob = exports2.SQLVarQuad = exports2.SQLVarString = exports2.SQLVarNull = exports2.SQLVarText = exports2.SQL_TYPE_NAMES = exports2.SQLVarBase = void 0;
    exports2.getFirebirdCharsetWidth = getFirebirdCharsetWidth;
    exports2.resolveTextEncoding = resolveTextEncoding;
    exports2.resolveTextCodec = resolveTextCodec;
    exports2.resolveTextState = resolveTextState;
    exports2.encodeConnectionText = encodeConnectionText;
    exports2.decodeConnectionText = decodeConnectionText;
    exports2.computeColumnKeys = computeColumnKeys;
    exports2.camelizeKey = camelizeKey;
    exports2.resolveKeyTransform = resolveKeyTransform;
    exports2.resolveNestTables = resolveNestTables;
    exports2.nestCell = nestCell;
    exports2.setCell = setCell;
    exports2.describeField = describeField;
    exports2.describeFields = describeFields;
    exports2.parseRecordCounts = parseRecordCounts;
    exports2.decodeFirebirdDate = decodeFirebirdDate;
    exports2.encodeFirebirdDate = encodeFirebirdDate;
    exports2.decodeFirebirdTime = decodeFirebirdTime;
    exports2.formatFirebirdDate = formatFirebirdDate;
    exports2.formatFirebirdTime = formatFirebirdTime;
    exports2.formatFirebirdTimeStamp = formatFirebirdTimeStamp;
    exports2.shouldReturnDateString = shouldReturnDateString;
    exports2.toScaledInteger = toScaledInteger;
    exports2.encodeDateTimeParts = encodeDateTimeParts;
    exports2.encodeUtcDateTimeParts = encodeUtcDateTimeParts;
    exports2.parseDateTimeParts = parseDateTimeParts;
    var const_1 = __importDefault(require_const());
    var serialize_1 = require_serialize();
    var codepages_1 = require_codepages();
    var utils_1 = require_utils();
    var temporal_1 = require_temporal();
    var time_zones_1 = require_time_zones();
    var DateOffset = 40587;
    var TimeCoeff = 864e5;
    var MsPerMinute = 6e4;
    var EMPTY_BUFFER = Buffer.alloc(0);
    var MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
    var MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
    function applyScale(value, scale) {
      if (!scale)
        return value;
      return scale < 0 ? value / Math.pow(10, -scale) : value * Math.pow(10, scale);
    }
    function formatScaledBigInt(value, scale) {
      const negative = value < 0n;
      let digits = (negative ? -value : value).toString();
      const sign = negative ? "-" : "";
      if (scale === 0)
        return sign + digits;
      if (scale > 0)
        return sign + digits + "0".repeat(scale);
      const places = -scale;
      if (digits.length <= places)
        digits = digits.padStart(places + 1, "0");
      return sign + digits.slice(0, -places) + "." + digits.slice(-places);
    }
    function decodeExactNumeric(value, scale, mode) {
      if (mode === "string" || value > MAX_SAFE_BIGINT || value < MIN_SAFE_BIGINT) {
        return formatScaledBigInt(value, scale);
      }
      return scale < 0 ? Number(value) / Math.pow(10, -scale) : Number(value) * Math.pow(10, scale);
    }
    function decodeLossyInt128(value, scale) {
      if (value > MAX_SAFE_BIGINT || value < MIN_SAFE_BIGINT) {
        return formatScaledBigInt(value, scale);
      }
      return applyScale(Number(value), scale);
    }
    var FirebirdToNodeEncoding = Object.freeze({
      UTF8: "utf8",
      UNICODE_FSS: "utf8",
      ISO8859_1: "latin1",
      LATIN1: "latin1",
      ASCII: "ascii",
      NONE: "latin1"
      // unspecified charset – treat as binary-safe latin1
    });
    var FirebirdCharsetWidths = {
      "UTF8": 4,
      "UNICODE_FSS": 3,
      // real Firebird names — the bare 'SJIS'/'EUCJ' keys never matched a
      // valid encoding option and silently resolved to width 1
      "SJIS_0208": 2,
      "EUCJ_0208": 2,
      "KSC_5601": 2,
      "BIG_5": 2,
      "GB_2312": 2,
      "GBK": 2,
      "CP943C": 2,
      "GB18030": 4
    };
    function getFirebirdCharsetWidth(charset) {
      if (!charset)
        return 4;
      const upper = charset.toUpperCase();
      return FirebirdCharsetWidths[upper] || 1;
    }
    function resolveTextEncoding(options) {
      const encoding = options && options.encoding ? options.encoding.toUpperCase() : const_1.default.DEFAULT_ENCODING;
      return FirebirdToNodeEncoding[encoding] || const_1.default.DEFAULT_ENCODING.toLowerCase();
    }
    function resolveTextCodec(options) {
      return resolveTextState(options).codec;
    }
    function resolveTextState(options) {
      const key = options ? options.encoding : void 0;
      if (options && options.__textState && options.__textState.key === key) {
        return options.__textState;
      }
      const encoding = (key || const_1.default.DEFAULT_ENCODING).toUpperCase();
      const state = {
        key,
        codec: FirebirdToNodeEncoding[encoding] ? null : (0, codepages_1.getCodec)(encoding),
        enc: FirebirdToNodeEncoding[encoding] || const_1.default.DEFAULT_ENCODING.toLowerCase(),
        width: getFirebirdCharsetWidth(encoding)
      };
      if (options) {
        options.__textState = state;
      }
      return state;
    }
    function encodeConnectionText(options, value) {
      const state = resolveTextState(options);
      if (state.codec) {
        return state.codec.encode(value);
      }
      if (state.enc === "ascii") {
        value = value.replace(/[^\x00-\x7F]/g, "?");
      }
      return Buffer.from(value, state.enc);
    }
    function decodeConnectionText(options, buffer) {
      const codec = resolveTextCodec(options);
      if (codec) {
        return codec.decode(buffer);
      }
      return buffer.toString(resolveTextEncoding(options));
    }
    var SQLVarBase = class {
    };
    exports2.SQLVarBase = SQLVarBase;
    function computeColumnKeys(output, nestTables, lowercaseKeys, transform) {
      return output.map((column) => {
        let key = column.alias || "";
        if (lowercaseKeys) {
          key = key.toLowerCase();
        }
        if (transform) {
          key = transform(key);
        }
        if (nestTables !== true && typeof nestTables !== "string") {
          return { key };
        }
        let table = column.relationAlias || column.relation || "";
        if (lowercaseKeys) {
          table = table.toLowerCase();
        }
        if (transform) {
          table = transform(table);
        }
        if (nestTables === true) {
          return { table, key };
        }
        return { key: table + nestTables + key };
      });
    }
    function camelizeKey(key) {
      const parts = String(key).toLowerCase().split("_");
      let out = parts[0] || "";
      for (let i = 1; i < parts.length; i++) {
        const part = parts[i];
        if (part) {
          out += part.charAt(0).toUpperCase() + part.slice(1);
        }
      }
      return out;
    }
    function resolveKeyTransform(queryOptions, connectionOptions) {
      const value = resolveQueryOption("transformKeys", queryOptions, connectionOptions);
      if (value === "camel") {
        return camelizeKey;
      }
      if (typeof value !== "function") {
        return void 0;
      }
      return (key) => {
        try {
          return String(value(key));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn('[node-firebird] transformKeys mapper threw for key "%s": %s \u2014 using the untransformed key', key, msg);
          return key;
        }
      };
    }
    function resolveQueryOption(name, queryOptions, connectionOptions) {
      if (queryOptions && queryOptions[name] !== void 0) {
        return queryOptions[name];
      }
      return connectionOptions ? connectionOptions[name] : void 0;
    }
    function resolveNestTables(queryOptions, connectionOptions) {
      return resolveQueryOption("nestTables", queryOptions, connectionOptions);
    }
    function nestCell(row, table) {
      if (table === void 0) {
        return row;
      }
      let nested = Object.prototype.hasOwnProperty.call(row, table) ? row[table] : void 0;
      if (!nested) {
        nested = {};
        setCell(row, table, nested);
      }
      return nested;
    }
    function setCell(row, key, value) {
      if (key === "__proto__") {
        Object.defineProperty(row, key, { value, writable: true, enumerable: true, configurable: true });
      } else {
        row[key] = value;
      }
    }
    exports2.SQL_TYPE_NAMES = {
      [const_1.default.SQL_TEXT]: "TEXT",
      [const_1.default.SQL_VARYING]: "VARYING",
      [const_1.default.SQL_SHORT]: "SHORT",
      [const_1.default.SQL_LONG]: "LONG",
      [const_1.default.SQL_FLOAT]: "FLOAT",
      [const_1.default.SQL_DOUBLE]: "DOUBLE",
      [const_1.default.SQL_D_FLOAT]: "D_FLOAT",
      [const_1.default.SQL_TIMESTAMP]: "TIMESTAMP",
      [const_1.default.SQL_BLOB]: "BLOB",
      [const_1.default.SQL_ARRAY]: "ARRAY",
      [const_1.default.SQL_QUAD]: "QUAD",
      [const_1.default.SQL_TYPE_TIME]: "TIME",
      [const_1.default.SQL_TYPE_DATE]: "DATE",
      [const_1.default.SQL_INT64]: "INT64",
      [const_1.default.SQL_INT128]: "INT128",
      [const_1.default.SQL_TIMESTAMP_TZ]: "TIMESTAMP_TZ",
      [const_1.default.SQL_TIMESTAMP_TZ_EX]: "TIMESTAMP_TZ_EX",
      [const_1.default.SQL_TIME_TZ]: "TIME_TZ",
      [const_1.default.SQL_TIME_TZ_EX]: "TIME_TZ_EX",
      [const_1.default.SQL_DEC16]: "DEC16",
      [const_1.default.SQL_DEC34]: "DEC34",
      [const_1.default.SQL_BOOLEAN]: "BOOLEAN",
      [const_1.default.SQL_NULL]: "NULL"
    };
    function describeField(meta) {
      return {
        type: meta.type,
        typeName: exports2.SQL_TYPE_NAMES[meta.type] || "UNKNOWN",
        subType: meta.subType,
        scale: meta.scale,
        // report the column's true declared length, not the widened fetch
        // buffer (see scaleOutputLengths)
        length: meta.nativeLength !== void 0 ? meta.nativeLength : meta.length,
        nullable: meta.nullable,
        field: meta.field,
        relation: meta.relation,
        relationAlias: meta.relationAlias,
        relationSchema: meta.relationSchema,
        alias: meta.alias
      };
    }
    function describeFields(output) {
      return (output || []).map(describeField);
    }
    function parseRecordCounts(buffer) {
      const counts = { selectCount: 0, insertCount: 0, updateCount: 0, deleteCount: 0 };
      if (!buffer || !buffer.length) {
        return counts;
      }
      try {
        const br = new serialize_1.BlrReader(buffer);
        while (br.pos < br.buffer.length) {
          const item = br.readByteCode();
          if (item === const_1.default.isc_info_end || item === const_1.default.isc_info_truncated) {
            break;
          }
          if (item === const_1.default.isc_info_sql_records) {
            br.pos += 2;
            continue;
          }
          switch (item) {
            case const_1.default.isc_info_req_select_count:
              counts.selectCount = br.readInt() || 0;
              break;
            case const_1.default.isc_info_req_insert_count:
              counts.insertCount = br.readInt() || 0;
              break;
            case const_1.default.isc_info_req_update_count:
              counts.updateCount = br.readInt() || 0;
              break;
            case const_1.default.isc_info_req_delete_count:
              counts.deleteCount = br.readInt() || 0;
              break;
            default:
              br.pos += 2 + br.buffer.readUInt16LE(br.pos);
          }
        }
      } catch (e) {
      }
      return counts;
    }
    var CS_OCTETS = 1;
    function isOctets(subType) {
      return (subType & 255) === CS_OCTETS;
    }
    var SQLVarText = class extends SQLVarBase {
      decode(data, lowerV13, options) {
        let ret;
        if (this.subType > 1 || this.subType === 0) {
          const state = resolveTextState(options);
          ret = state.codec ? state.codec.decode(data.readBuffer(this.length) || EMPTY_BUFFER) : data.readText(this.length, state.enc);
          const charLength = Math.floor(this.length / state.width);
          if (ret.length > charLength) {
            ret = ret.substring(0, charLength);
          }
        } else {
          ret = data.readBuffer(this.length);
        }
        if (!lowerV13 || !data.readInt()) {
          return ret;
        }
        return null;
      }
      calcBlr(blr) {
        if (isOctets(this.subType)) {
          blr.addByte(const_1.default.blr_text2);
          blr.addWord(CS_OCTETS);
        } else {
          blr.addByte(const_1.default.blr_text);
        }
        blr.addWord(this.length);
      }
    };
    exports2.SQLVarText = SQLVarText;
    var SQLVarNull = class extends SQLVarText {
    };
    exports2.SQLVarNull = SQLVarNull;
    var SQLVarString = class extends SQLVarBase {
      decode(data, lowerV13, options) {
        let ret;
        if (this.subType > 1 || this.subType === 0) {
          const state = resolveTextState(options);
          ret = state.codec ? state.codec.decode(data.readArray() || EMPTY_BUFFER) : data.readString(state.enc);
        } else {
          ret = data.readBuffer();
        }
        if (!lowerV13 || !data.readInt()) {
          return ret;
        }
        return null;
      }
      calcBlr(blr) {
        if (isOctets(this.subType)) {
          blr.addByte(const_1.default.blr_varying2);
          blr.addWord(CS_OCTETS);
        } else {
          blr.addByte(const_1.default.blr_varying);
        }
        blr.addWord(this.length);
      }
    };
    exports2.SQLVarString = SQLVarString;
    var SQLVarQuad = class extends SQLVarBase {
      decode(data, lowerV13) {
        var ret = data.readQuad();
        if (!lowerV13 || !data.readInt()) {
          return ret;
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_quad);
        blr.addShort(this.scale);
      }
    };
    exports2.SQLVarQuad = SQLVarQuad;
    var SQLVarBlob = class extends SQLVarQuad {
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_quad);
        blr.addShort(0);
      }
      /**
       * Output messages describe a BLOB as a blob (blr_blob2: sub_type,
       * charset), as libfbclient does, not as an opaque blr_quad. Since the
       * 2026-12 security fix in EXE_receive (FirebirdSQL/firebird 590350762)
       * the engine only registers the blob ids of dtype_blob output fields
       * with the transaction: an id received through a blr_quad field (e.g.
       * a selectable procedure's output blob) then fails op_open_blob with
       * "Invalid BLOB ID". For BLOB columns the describe scale carries the
       * character set (0 for binary blobs).
       */
      calcOutputBlr(blr) {
        blr.addByte(const_1.default.blr_blob2);
        blr.addWord(this.subType & 65535);
        blr.addWord(this.subType === const_1.default.isc_blob_text ? this.scale & 65535 : 0);
      }
    };
    exports2.SQLVarBlob = SQLVarBlob;
    var SQLVarArray = class extends SQLVarQuad {
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_quad);
        blr.addShort(0);
      }
    };
    exports2.SQLVarArray = SQLVarArray;
    var SQLVarInt = class extends SQLVarBase {
      decode(data, lowerV13) {
        var ret = data.readInt();
        ret = applyScale(ret, this.scale);
        if (!lowerV13 || !data.readInt()) {
          return ret;
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_long);
        blr.addShort(this.scale);
      }
    };
    exports2.SQLVarInt = SQLVarInt;
    var SQLVarShort = class extends SQLVarInt {
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_short);
        blr.addShort(this.scale);
      }
    };
    exports2.SQLVarShort = SQLVarShort;
    var SQLVarInt64 = class extends SQLVarBase {
      decode(data, lowerV13, options) {
        const mode = options?.numericMode || const_1.default.NUMERIC_MODE_LOSSY;
        let ret;
        if (mode === const_1.default.NUMERIC_MODE_LOSSY) {
          ret = data.readInt64();
          ret = applyScale(ret, this.scale);
        } else {
          ret = decodeExactNumeric(data.readInt64BigInt(), this.scale, mode);
        }
        if (!lowerV13 || !data.readInt()) {
          return ret;
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_int64);
        blr.addShort(this.scale);
      }
    };
    exports2.SQLVarInt64 = SQLVarInt64;
    var SQLVarInt128 = class extends SQLVarBase {
      decode(data, lowerV13, options) {
        const mode = options?.numericMode || const_1.default.NUMERIC_MODE_LOSSY;
        const ret = mode === const_1.default.NUMERIC_MODE_LOSSY ? decodeLossyInt128(data.readInt128Signed(), this.scale) : decodeExactNumeric(data.readInt128Signed(), this.scale, mode);
        if (!lowerV13 || !data.readInt()) {
          return ret;
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_int128);
        blr.addShort(this.scale);
      }
    };
    exports2.SQLVarInt128 = SQLVarInt128;
    var SQLVarDecFloat16 = class extends SQLVarBase {
      decode(data, lowerV13) {
        var ret = data.readDecFloat16();
        if (!lowerV13 || !data.readInt()) {
          return ret;
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_dec64);
      }
    };
    exports2.SQLVarDecFloat16 = SQLVarDecFloat16;
    var SQLVarDecFloat34 = class extends SQLVarBase {
      decode(data, lowerV13) {
        var ret = data.readDecFloat34();
        if (!lowerV13 || !data.readInt()) {
          return ret;
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_dec128);
      }
    };
    exports2.SQLVarDecFloat34 = SQLVarDecFloat34;
    var SQLVarFloat = class extends SQLVarBase {
      decode(data, lowerV13) {
        var ret = data.readFloat();
        if (!lowerV13 || !data.readInt()) {
          return ret;
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_float);
      }
    };
    exports2.SQLVarFloat = SQLVarFloat;
    var SQLVarDouble = class extends SQLVarBase {
      decode(data, lowerV13) {
        var ret = data.readDouble();
        if (!lowerV13 || !data.readInt()) {
          return ret;
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_double);
      }
    };
    exports2.SQLVarDouble = SQLVarDouble;
    function pad2(n) {
      return n < 10 ? "0" + n : String(n);
    }
    function pad4(n) {
      if (n >= 1e3)
        return String(n);
      if (n >= 100)
        return "0" + n;
      if (n >= 10)
        return "00" + n;
      return "000" + n;
    }
    function decodeFirebirdDate(nday) {
      const z = nday - DateOffset + 719468;
      const era = Math.floor(z / 146097);
      const doe = z - era * 146097;
      const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
      let year = yoe + era * 400;
      const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
      const mp = Math.floor((5 * doy + 2) / 153);
      const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
      const month = mp + (mp < 10 ? 3 : -9);
      if (month <= 2)
        year += 1;
      return { year, month, day };
    }
    function encodeFirebirdDate(year, month, day) {
      const y = month <= 2 ? year - 1 : year;
      const era = Math.floor(y / 400);
      const yoe = y - era * 400;
      const mp = month + (month > 2 ? -3 : 9);
      const doy = Math.floor((153 * mp + 2) / 5) + day - 1;
      const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
      return era * 146097 + doe - 719468 + DateOffset;
    }
    function decodeFirebirdTime(ticks) {
      const fractions = ticks % 1e4;
      const totalSeconds = (ticks - fractions) / 1e4;
      const seconds = totalSeconds % 60;
      const totalMinutes = (totalSeconds - seconds) / 60;
      const minutes = totalMinutes % 60;
      const hours = (totalMinutes - minutes) / 60;
      return { hours, minutes, seconds, fractions };
    }
    function formatFirebirdDate(nday) {
      const { year, month, day } = decodeFirebirdDate(nday);
      const yearStr = year < 0 ? "-" + pad4(-year) : pad4(year);
      return yearStr + "-" + pad2(month) + "-" + pad2(day);
    }
    function formatFirebirdTime(ticks) {
      const { hours, minutes, seconds, fractions } = decodeFirebirdTime(ticks);
      return pad2(hours) + ":" + pad2(minutes) + ":" + pad2(seconds) + "." + pad4(fractions);
    }
    function formatFirebirdTimeStamp(nday, ticks) {
      return formatFirebirdDate(nday) + " " + formatFirebirdTime(ticks);
    }
    function shouldReturnDateString(kind, options) {
      const ds = options && options.dateStrings;
      if (!ds)
        return false;
      if (ds === true)
        return true;
      if (Array.isArray(ds)) {
        for (let i = 0; i < ds.length; i++) {
          if (String(ds[i]).toUpperCase() === kind)
            return true;
        }
      }
      return false;
    }
    var SQLVarDate = class extends SQLVarBase {
      decode(data, lowerV13, options) {
        var ret = data.readInt();
        if (!lowerV13 || !data.readInt()) {
          if (shouldReturnDateString("DATE", options)) {
            return formatFirebirdDate(ret);
          }
          if ((0, temporal_1.wantsTemporal)(options)) {
            const p = decodeFirebirdDate(ret);
            return (0, temporal_1.toPlainDate)(p.year, p.month, p.day);
          }
          var d = /* @__PURE__ */ new Date(0);
          d.setMilliseconds((ret - DateOffset) * TimeCoeff + d.getTimezoneOffset() * MsPerMinute);
          return d;
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_sql_date);
      }
    };
    exports2.SQLVarDate = SQLVarDate;
    var SQLVarTime = class extends SQLVarBase {
      decode(data, lowerV13, options) {
        var ret = data.readUInt();
        if (!lowerV13 || !data.readInt()) {
          if (shouldReturnDateString("TIME", options)) {
            return formatFirebirdTime(ret);
          }
          if ((0, temporal_1.wantsTemporal)(options)) {
            const t = decodeFirebirdTime(ret);
            return (0, temporal_1.toPlainTime)(t.hours, t.minutes, t.seconds, t.fractions);
          }
          var d = /* @__PURE__ */ new Date(0);
          d.setMilliseconds(Math.floor(ret / 10) + d.getTimezoneOffset() * MsPerMinute);
          return d;
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_sql_time);
      }
    };
    exports2.SQLVarTime = SQLVarTime;
    var SQLVarTimeStamp = class extends SQLVarBase {
      decode(data, lowerV13, options) {
        var date = data.readInt();
        var time = data.readUInt();
        if (!lowerV13 || !data.readInt()) {
          if (shouldReturnDateString("TIMESTAMP", options)) {
            return formatFirebirdTimeStamp(date, time);
          }
          if ((0, temporal_1.wantsTemporal)(options)) {
            const p = decodeFirebirdDate(date);
            const t = decodeFirebirdTime(time);
            return (0, temporal_1.toPlainDateTime)(p.year, p.month, p.day, t.hours, t.minutes, t.seconds, t.fractions);
          }
          var d = /* @__PURE__ */ new Date(0);
          d.setMilliseconds((date - DateOffset) * TimeCoeff + Math.floor(time / 10) + d.getTimezoneOffset() * MsPerMinute);
          return d;
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_timestamp);
      }
    };
    exports2.SQLVarTimeStamp = SQLVarTimeStamp;
    var SQLVarTimeTz = class extends SQLVarBase {
      decode(data, lowerV13, options) {
        var time = data.readUInt();
        var zone = data.readInt() & 65535;
        if (!lowerV13 || !data.readInt()) {
          if ((0, temporal_1.wantsTemporal)(options)) {
            return (0, temporal_1.zonedTimeText)(time, (0, time_zones_1.zoneIdName)(zone) || "UTC");
          }
          return new Date(Math.floor(time / 10));
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_sql_time_tz);
      }
    };
    exports2.SQLVarTimeTz = SQLVarTimeTz;
    var SQLVarTimeTzEx = class extends SQLVarTimeTz {
      decode(data, lowerV13, options) {
        var time = data.readUInt();
        var zone = data.readInt() & 65535;
        var offset = data.readInt();
        if (!lowerV13 || !data.readInt()) {
          if ((0, temporal_1.wantsTemporal)(options)) {
            const name = (0, time_zones_1.zoneIdName)(zone);
            return (0, temporal_1.zonedTimeText)(time, name || (0, time_zones_1.offsetText)(offset), offset);
          }
          return new Date(Math.floor(time / 10));
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_ex_time_tz);
      }
    };
    exports2.SQLVarTimeTzEx = SQLVarTimeTzEx;
    var SQLVarTimeStampTz = class extends SQLVarBase {
      decode(data, lowerV13, options) {
        var date = data.readInt();
        var time = data.readUInt();
        var zone = data.readInt() & 65535;
        if (!lowerV13 || !data.readInt()) {
          if ((0, temporal_1.wantsTemporal)(options)) {
            return (0, temporal_1.toZonedDateTime)((0, temporal_1.partsToEpochNs)(date, time), (0, time_zones_1.zoneIdName)(zone));
          }
          return new Date((date - DateOffset) * TimeCoeff + Math.floor(time / 10));
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_timestamp_tz);
      }
    };
    exports2.SQLVarTimeStampTz = SQLVarTimeStampTz;
    var SQLVarTimeStampTzEx = class extends SQLVarTimeStampTz {
      decode(data, lowerV13, options) {
        var date = data.readInt();
        var time = data.readUInt();
        var zone = data.readInt() & 65535;
        var offset = data.readInt();
        if (!lowerV13 || !data.readInt()) {
          if ((0, temporal_1.wantsTemporal)(options)) {
            return (0, temporal_1.toZonedDateTime)((0, temporal_1.partsToEpochNs)(date, time), (0, time_zones_1.zoneIdName)(zone), offset);
          }
          return new Date((date - DateOffset) * TimeCoeff + Math.floor(time / 10));
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_ex_timestamp_tz);
      }
    };
    exports2.SQLVarTimeStampTzEx = SQLVarTimeStampTzEx;
    var SQLVarBoolean = class extends SQLVarBase {
      decode(data, lowerV13) {
        var ret = data.readInt();
        if (!lowerV13 || !data.readInt()) {
          return Boolean(ret);
        }
        return null;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_bool);
      }
    };
    exports2.SQLVarBoolean = SQLVarBoolean;
    var SQLParamInt = class {
      constructor(value) {
        this.value = value;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_long);
        blr.addShort(0);
      }
      encode(data) {
        if (this.value != null) {
          data.addInt(this.value);
        } else {
          data.addInt(0);
          data.addInt(1);
        }
      }
    };
    exports2.SQLParamInt = SQLParamInt;
    var SQLParamInt64 = class {
      constructor(value) {
        this.value = value;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_int64);
        blr.addShort(0);
      }
      encode(data) {
        if (this.value != null) {
          data.addInt64(this.value);
        } else {
          data.addInt64(0);
          data.addInt(1);
        }
      }
    };
    exports2.SQLParamInt64 = SQLParamInt64;
    var SQLParamInt128 = class {
      constructor(value) {
        this.value = value;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_int128);
        blr.addShort(0);
      }
      encode(data) {
        if (this.value != null) {
          data.addInt128(this.value);
        } else {
          data.addInt128(0);
          data.addInt(1);
        }
      }
    };
    exports2.SQLParamInt128 = SQLParamInt128;
    var FIXED_POINT_RE = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/;
    function toScaledInteger(value, scale, bits) {
      if (!Number.isSafeInteger(scale)) {
        throw new TypeError("Fixed-point scale must be an integer");
      }
      if (typeof value === "number" && !Number.isFinite(value)) {
        throw new TypeError("Fixed-point value must be finite");
      }
      if (typeof value !== "number" && typeof value !== "string" && typeof value !== "bigint") {
        throw new TypeError("Fixed-point value must be a number, string, or bigint");
      }
      const text = String(value).trim();
      const match = FIXED_POINT_RE.exec(text);
      if (!match) {
        throw new TypeError("Invalid fixed-point value: " + text);
      }
      const negative = match[1] === "-";
      const integer = match[2] || "0";
      const fraction = match[3] !== void 0 ? match[3] : match[4] || "";
      const exponent = match[5] === void 0 ? 0 : Number(match[5]);
      if (!Number.isSafeInteger(exponent)) {
        throw new RangeError("Fixed-point exponent is outside the supported range: " + match[5]);
      }
      let digits = (integer + fraction).replace(/^0+/, "") || "0";
      if (digits === "0")
        return 0n;
      const shift = exponent - fraction.length - scale;
      let coefficientDigits;
      let roundUp = false;
      if (shift >= 0) {
        if (digits.length + shift > 40) {
          throw new RangeError("Fixed-point value is outside the signed " + bits + "-bit range: " + text);
        }
        coefficientDigits = digits + "0".repeat(shift);
      } else {
        const discarded = -shift;
        if (discarded < digits.length) {
          const split = digits.length - discarded;
          coefficientDigits = digits.slice(0, split);
          roundUp = digits.charCodeAt(split) >= 53;
        } else {
          coefficientDigits = "0";
          roundUp = discarded === digits.length && digits.charCodeAt(0) >= 53;
        }
      }
      let coefficient = BigInt(coefficientDigits);
      if (roundUp)
        coefficient += 1n;
      if (negative)
        coefficient = -coefficient;
      const width = BigInt(bits);
      const min = -(1n << width - 1n);
      const max = (1n << width - 1n) - 1n;
      if (coefficient < min || coefficient > max) {
        throw new RangeError("Fixed-point value is outside the signed " + bits + "-bit range: " + text);
      }
      return coefficient;
    }
    var SQLParamDecFloat16 = class {
      constructor(value) {
        this.value = value;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_dec64);
      }
      encode(data) {
        if (this.value != null) {
          data.addDecFloat16(this.value);
        } else {
          data.addDecFloat16(0);
          data.addInt(1);
        }
      }
    };
    exports2.SQLParamDecFloat16 = SQLParamDecFloat16;
    var SQLParamDecFloat34 = class {
      constructor(value) {
        this.value = value;
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_dec128);
      }
      encode(data) {
        if (this.value != null) {
          data.addDecFloat34(this.value);
        } else {
          data.addDecFloat34(0);
          data.addInt(1);
        }
      }
    };
    exports2.SQLParamDecFloat34 = SQLParamDecFloat34;
    var SQLParamDouble = class {
      constructor(value) {
        this.value = value;
      }
      encode(data) {
        if (this.value != null) {
          data.addDouble(this.value);
        } else {
          data.addDouble(0);
          data.addInt(1);
        }
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_double);
      }
    };
    exports2.SQLParamDouble = SQLParamDouble;
    var SQLParamString = class {
      constructor(value) {
        this.value = value;
      }
      encode(data) {
        if (this.value != null) {
          data.addText(this.value, const_1.default.DEFAULT_ENCODING);
        } else {
          data.addInt(1);
        }
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_text);
        var len = this.value ? Buffer.byteLength(this.value, const_1.default.DEFAULT_ENCODING) : 0;
        blr.addWord(len);
      }
    };
    exports2.SQLParamString = SQLParamString;
    var SQLParamBuffer = class {
      constructor(value) {
        this.value = value;
      }
      encode(data) {
        if (this.value != null) {
          data.addParamBuffer(this.value);
        } else {
          data.addInt(1);
        }
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_text);
        var len = this.value ? this.value.length : 0;
        blr.addWord(len);
      }
    };
    exports2.SQLParamBuffer = SQLParamBuffer;
    var SQLParamOctets = class extends SQLParamBuffer {
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_text2);
        blr.addWord(CS_OCTETS);
        var len = this.value ? this.value.length : 0;
        blr.addWord(len);
      }
    };
    exports2.SQLParamOctets = SQLParamOctets;
    function encodeDateTimeParts(value) {
      var ms = value.getTime() - value.getTimezoneOffset() * MsPerMinute;
      var time = ms % TimeCoeff;
      var date = (ms - time) / TimeCoeff + DateOffset;
      time *= 10;
      if (time < 0) {
        date--;
        time = TimeCoeff * 10 + time;
      }
      return { date, time };
    }
    exports2.UTC_TIME_ZONE_ID = 64909;
    exports2.UTC_TIME_ZONE_WIRE = exports2.UTC_TIME_ZONE_ID << 16 >> 16;
    exports2.ONE_DAY_OFFSET_BASE = 1439;
    function encodeUtcDateTimeParts(value) {
      var ms = value.getTime();
      var time = ms % TimeCoeff;
      var date = (ms - time) / TimeCoeff + DateOffset;
      time *= 10;
      if (time < 0) {
        date--;
        time = TimeCoeff * 10 + time;
      }
      return { date, time };
    }
    var SQLParamQuad = class {
      constructor(value) {
        this.value = value;
      }
      encode(data) {
        if (this.value != null) {
          data.addInt(this.value.high);
          data.addInt(this.value.low);
        } else {
          data.addInt(0);
          data.addInt(0);
          data.addInt(1);
        }
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_quad);
        blr.addShort(0);
      }
    };
    exports2.SQLParamQuad = SQLParamQuad;
    var ISO_WALL_DATETIME_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.(\d+))?)?)?$/;
    var DMY_WALL_DATETIME_RE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.(\d+))?)?)?$/;
    var WALL_TIME_ONLY_RE = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.(\d+))?)?$/;
    function encodeFirebirdTimeTicks(hours, minutes, seconds, fractionDigits) {
      const frac = fractionDigits ? Number(fractionDigits.padEnd(4, "0").slice(0, 4)) : 0;
      return (hours * 3600 + minutes * 60 + seconds) * 1e4 + frac;
    }
    function parseDateTimeParts(value) {
      if (value instanceof Date) {
        return encodeDateTimeParts(value);
      }
      if (typeof value === "number") {
        return encodeDateTimeParts(new Date(value));
      }
      const trimmed = String(value).trim();
      const iso = ISO_WALL_DATETIME_RE.exec(trimmed);
      if (iso) {
        const date = encodeFirebirdDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
        const time = iso[4] !== void 0 ? encodeFirebirdTimeTicks(Number(iso[4]), Number(iso[5]), Number(iso[6] || 0), iso[7]) : 0;
        return { date, time };
      }
      const dmy = DMY_WALL_DATETIME_RE.exec(trimmed);
      if (dmy) {
        const date = encodeFirebirdDate(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
        const time = dmy[4] !== void 0 ? encodeFirebirdTimeTicks(Number(dmy[4]), Number(dmy[5]), Number(dmy[6] || 0), dmy[7]) : 0;
        return { date, time };
      }
      const tm = WALL_TIME_ONLY_RE.exec(trimmed);
      if (tm) {
        const time = encodeFirebirdTimeTicks(Number(tm[1]), Number(tm[2]), Number(tm[3] || 0), tm[4]);
        return { date: DateOffset, time };
      }
      return encodeDateTimeParts((0, utils_1.parseDate)(trimmed));
    }
    var SQLParamDate = class {
      constructor(value) {
        this.value = value;
      }
      encode(data) {
        if (this.value != null) {
          var parts = this.value instanceof Date || typeof this.value === "string" ? parseDateTimeParts(this.value) : this.value;
          data.addInt(parts.date);
          data.addUInt(parts.time);
        } else {
          data.addInt(0);
          data.addUInt(0);
          data.addInt(1);
        }
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_timestamp);
      }
    };
    exports2.SQLParamDate = SQLParamDate;
    var SQLParamTimeTz = class {
      constructor(value, timeZoneWire = exports2.UTC_TIME_ZONE_WIRE) {
        this.value = value;
        this.timeZoneWire = timeZoneWire;
      }
      encode(data) {
        if (this.value != null) {
          var parts = this.value instanceof Date ? encodeUtcDateTimeParts(this.value) : this.value;
          data.addUInt(parts.time);
          data.addInt(this.timeZoneWire);
        } else {
          data.addUInt(0);
          data.addInt(0);
          data.addInt(1);
        }
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_sql_time_tz);
      }
    };
    exports2.SQLParamTimeTz = SQLParamTimeTz;
    var SQLParamTimeStampTz = class {
      constructor(value, timeZoneWire = exports2.UTC_TIME_ZONE_WIRE) {
        this.value = value;
        this.timeZoneWire = timeZoneWire;
      }
      encode(data) {
        if (this.value != null) {
          var parts = this.value instanceof Date ? encodeUtcDateTimeParts(this.value) : this.value;
          data.addInt(parts.date);
          data.addUInt(parts.time);
          data.addInt(this.timeZoneWire);
        } else {
          data.addInt(0);
          data.addUInt(0);
          data.addInt(0);
          data.addInt(1);
        }
      }
      calcBlr(blr) {
        blr.addByte(const_1.default.blr_timestamp_tz);
      }
    };
    exports2.SQLParamTimeStampTz = SQLParamTimeStampTz;
    var SQLParamBool = class {
      constructor(value, asBoolean = false) {
        this.value = value;
        this.asBoolean = asBoolean;
      }
      encode(data) {
        if (this.asBoolean) {
          data.addBuffer(Buffer.from([this.value ? 1 : 0]));
          data.addAlignment(1);
          return;
        }
        if (this.value != null) {
          data.addInt(this.value ? 1 : 0);
        } else {
          data.addInt(0);
          data.addInt(1);
        }
      }
      calcBlr(blr) {
        if (this.asBoolean) {
          blr.addByte(const_1.default.blr_bool);
          return;
        }
        blr.addByte(const_1.default.blr_short);
        blr.addShort(0);
      }
    };
    exports2.SQLParamBool = SQLParamBool;
  }
});

// node_modules/node-firebird/lib/wire/service.js
var require_service = __commonJS({
  "node_modules/node-firebird/lib/wire/service.js"(exports2, module2) {
    "use strict";
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    var events_1 = __importDefault(require("events"));
    var stream_1 = __importDefault(require("stream"));
    var const_1 = __importDefault(require_const());
    var serialize_1 = require_serialize();
    var callback_1 = require_callback();
    function isEmpty(obj) {
      for (var p in obj)
        return false;
      return true;
    }
    var SHUTDOWN_KIND = {
      0: const_1.default.isc_spb_prp_shutdown_db,
      1: const_1.default.isc_spb_prp_deny_new_transactions,
      2: const_1.default.isc_spb_prp_deny_new_attachments
    };
    var SHUTDOWNEX_KIND = {
      0: const_1.default.isc_spb_prp_force_shutdown,
      1: const_1.default.isc_spb_prp_transactions_shutdown,
      2: const_1.default.isc_spb_prp_attachments_shutdown
    };
    var SHUTDOWNEX_MODE = {
      //0: isc_spb_prp_sm_normal,
      1: const_1.default.isc_spb_prp_sm_multi,
      2: const_1.default.isc_spb_prp_sm_single,
      3: const_1.default.isc_spb_prp_sm_full
    };
    var ShutdownMode = { NORMAL: 0, MULTI: 1, SINGLE: 2, FULL: 3 };
    function addGbakSharedItems(blr, options) {
      var strings = [
        [const_1.default.isc_spb_bkp_skip_data, options.skipdata],
        [const_1.default.isc_spb_bkp_include_data, options.includedata],
        [const_1.default.isc_spb_bkp_skip_schema_data, options.skipschemadata],
        [const_1.default.isc_spb_bkp_include_schema_data, options.includeschemadata],
        [const_1.default.isc_spb_bkp_crypt, options.crypt],
        [const_1.default.isc_spb_bkp_keyholder, options.keyholder],
        [const_1.default.isc_spb_bkp_keyname, options.keyname],
        [const_1.default.isc_spb_bkp_stat, options.stats]
      ];
      for (var i = 0; i < strings.length; i++) {
        var value = strings[i][1];
        if (value != null && value !== "")
          blr.addString2(strings[i][0], value, const_1.default.DEFAULT_ENCODING);
      }
      if (options.parallelworkers)
        blr.addByteInt32(const_1.default.isc_spb_bkp_parallel_workers, options.parallelworkers);
    }
    function gbakSharedBits(options) {
      var opts = 0;
      if (options.directio)
        opts = opts | const_1.default.isc_spb_bkp_direct_io;
      if (options.fastpath)
        opts = opts | const_1.default.isc_spb_bkp_fast_path;
      return opts;
    }
    function toList(value) {
      if (value == null)
        return [];
      return (Array.isArray(value) ? value : [value]).filter(function(v) {
        return v != null && v !== "";
      });
    }
    var ShutdownKind = { FORCED: 0, DENY_TRANSACTION: 1, DENY_ATTACHMENT: 2 };
    var ServiceManager = class extends events_1.default.EventEmitter {
      static {
        this.ShutdownMode = ShutdownMode;
      }
      static {
        this.ShutdownKind = ShutdownKind;
      }
      constructor(connection) {
        super();
        this._infosmapping = {
          "50": "dbinfo",
          "51": "licenses",
          "52": "licenseoptions",
          "53": "fbconfig",
          "54": "svcversion",
          "55": "fbversion",
          "56": "fbimplementation",
          "57": "fbcapatibilities",
          "58": "pathsecuritydb",
          "59": "fbenv",
          "60": "fbenvlock",
          "61": "fbenvmsg",
          "62": "",
          "63": "",
          "64": "",
          "65": "",
          "66": "limbotrans",
          "67": "",
          "68": "fbusers",
          "78": ""
        };
        this.connection = connection;
        connection.svc = this;
      }
      _createOutputStream(optread, buffersize, callback) {
        var self = this;
        optread = optread || "byline";
        var t = new stream_1.default.Readable({ objectMode: optread === "byline" });
        t.__proto__._read = function() {
          var selfread = this;
          var fct = optread === "byline" ? self.readline : self.readeof;
          fct.call(self, { buffersize: buffersize ?? void 0 }, function(err, data) {
            if (err) {
              selfread.push(err.message, const_1.default.DEFAULT_ENCODING);
              return;
            }
            if (data && data.line && data.line.length)
              selfread.push(data.line, const_1.default.DEFAULT_ENCODING);
            else
              selfread.push(null);
          });
        };
        callback(null, t);
      }
      _processcapabilities(blr, res) {
        var capArray = [
          "WAL_SUPPORT",
          "MULTI_CLIENT_SUPPORT",
          "REMOTE_HOP_SUPPORT",
          "NO_SVR_STATS_SUPPORT",
          "NO_DB_STATS_SUPPORT",
          "LOCAL_ENGINE_SUPPORT",
          "NO_FORCED_WRITE_SUPPORT",
          "NO_SHUTDOWN_SUPPORT",
          "NO_SERVER_SHUTDOWN_SUPPORT",
          "SERVER_CONFIG_SUPPORT",
          "QUOTED_FILENAME_SUPPORT"
        ];
        var dbcapa = [];
        res[this._infosmapping[57]] = dbcapa;
        var caps = blr.readInt32();
        for (var i = 0; i < capArray.length; ++i)
          if (caps & 1 << i)
            dbcapa.push(capArray[i]);
      }
      _processdbinfo(blr, res) {
        var tinfo = blr.readByteCode();
        var dbinfo = {
          database: [],
          nbattachment: 0,
          nbdatabase: 0
        };
        res[this._infosmapping[50]] = dbinfo;
        for (; tinfo != const_1.default.isc_info_flag_end; tinfo = blr.readByteCode()) {
          switch (tinfo) {
            case const_1.default.isc_spb_dbname:
              dbinfo.database.push(blr.readString());
              break;
            case const_1.default.isc_spb_num_att:
              dbinfo.nbattachment = blr.readInt32();
              break;
            case const_1.default.isc_spb_num_db:
              dbinfo.nbdatabase = blr.readInt32();
              break;
          }
        }
      }
      _processquery(buffer, callback) {
        if (!Buffer.isBuffer(buffer)) {
          (0, callback_1.doError)(new Error("Malformed service-manager response: missing BLR buffer"), callback);
          return;
        }
        try {
          var br = new serialize_1.BlrReader(buffer);
          var tinfo = br.readByteCode();
          var res = { result: 0 };
          for (; tinfo !== const_1.default.isc_info_end; tinfo = br.readByteCode()) {
            switch (tinfo) {
              case const_1.default.isc_info_svc_server_version:
              case const_1.default.isc_info_svc_implementation:
              case const_1.default.isc_info_svc_user_dbpath:
              case const_1.default.isc_info_svc_get_env:
              case const_1.default.isc_info_svc_get_env_lock:
              case const_1.default.isc_info_svc_get_env_msg:
                res[this._infosmapping[tinfo]] = br.readString();
                break;
              case const_1.default.isc_info_svc_version:
                res[this._infosmapping[tinfo]] = br.readInt32();
                break;
              case const_1.default.isc_info_svc_svr_db_info:
                this._processdbinfo(br, res);
                break;
              case const_1.default.isc_info_svc_limbo_trans:
                for (; tinfo !== const_1.default.isc_info_flag_end; tinfo = br.readByteCode())
                  break;
              case const_1.default.isc_info_svc_get_users:
                br.pos += 2;
                res[this._infosmapping[tinfo]] = [];
                break;
              case const_1.default.isc_spb_sec_username:
                var tuser = res[this._infosmapping[68]];
                tuser.push({});
                tuser[tuser.length - 1].username = br.readString();
                break;
              case const_1.default.isc_spb_sec_firstname:
                var tuser = res[this._infosmapping[68]];
                var user = tuser[tuser.length - 1];
                user.firstname = br.readString();
                break;
              case const_1.default.isc_spb_sec_middlename:
                var tuser = res[this._infosmapping[68]];
                var user = tuser[tuser.length - 1];
                user.middlename = br.readString();
                break;
              case const_1.default.isc_spb_sec_lastname:
                var tuser = res[this._infosmapping[68]];
                var user = tuser[tuser.length - 1];
                user.lastname = br.readString();
                break;
              case const_1.default.isc_spb_sec_groupid:
                var tuser = res[this._infosmapping[68]];
                var user = tuser[tuser.length - 1];
                user.groupid = br.readInt32();
                break;
              case const_1.default.isc_spb_sec_userid:
                var tuser = res[this._infosmapping[68]];
                var user = tuser[tuser.length - 1];
                user.userid = br.readInt32();
                break;
              case const_1.default.isc_spb_sec_admin:
                var tuser = res[this._infosmapping[68]];
                var user = tuser[tuser.length - 1];
                user.admin = br.readInt32();
                break;
              case const_1.default.isc_info_svc_line:
                res.line = br.readString();
                break;
              case const_1.default.isc_info_svc_to_eof:
                res.line = br.readString();
                break;
              case const_1.default.isc_info_truncated:
                res.result = 1;
                break;
              case const_1.default.isc_info_data_not_ready:
                res.result = 2;
                break;
              case const_1.default.isc_info_svc_timeout:
                res.result = 3;
                break;
              case const_1.default.isc_info_svc_stdin:
                break;
              case const_1.default.isc_info_svc_capabilities:
                this._processcapabilities(br, res);
                break;
            }
          }
          callback(null, res);
        } catch (err) {
          (0, callback_1.doError)(new Error("Malformed service-manager response: " + err.message), callback);
        }
      }
      detach(callback, force) {
        var self = this;
        if (!force && self.connection._pending.length > 0) {
          self.connection._detachAuto = true;
          self.connection._detachCallback = callback;
          return self;
        }
        self.connection.svcdetach(function(err, obj) {
          self.connection.disconnect();
          self.emit("detach", false);
          if (callback)
            callback(err, obj);
        }, force);
        return self;
      }
      backup(options, callback) {
        var dbpath = options.database || this.connection.options.filename || this.connection.options.database;
        var verbose = options.verbose || false;
        var rawBckfiles = options.backupfiles || options.files || null;
        var bckfiles = rawBckfiles ? Array.isArray(rawBckfiles) ? rawBckfiles : [{ filename: rawBckfiles, sizefile: "0" }] : null;
        var factor = options.factor || 0;
        var ignorechecksums = options.ignorechecksums || false;
        var ignorelimbo = options.ignorelimbo || false;
        var metadataonly = options.metadataonly || false;
        var nogarbagecollect = options.nogarbagecollect || options.nogarbasecollect || false;
        var olddescriptions = options.olddescriptions || false;
        var nontransportable = options.nontransportable || false;
        var convert = options.convert || false;
        var expand = options.expand || false;
        var notriggers = options.notriggers || false;
        var zip = options.zip || false;
        if (dbpath == null || dbpath.length === 0) {
          (0, callback_1.doError)(new Error("No database specified"), callback);
          return;
        }
        if (bckfiles == null || bckfiles.length === 0) {
          (0, callback_1.doError)(new Error("No backup path specified"), callback);
          return;
        }
        var blr = this.connection._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_backup);
        blr.addString2(const_1.default.isc_spb_dbname, dbpath, const_1.default.DEFAULT_ENCODING);
        for (var i = 0; i < bckfiles.length; i++) {
          blr.addString2(const_1.default.isc_spb_bkp_file, bckfiles[i].filename, const_1.default.DEFAULT_ENCODING);
          if (i !== bckfiles.length - 1)
            blr.addString2(const_1.default.isc_spb_bkp_length, bckfiles[i].sizefile, const_1.default.DEFAULT_ENCODING);
        }
        if (factor)
          blr.addByteInt32(const_1.default.isc_spb_bkp_factor, factor);
        addGbakSharedItems(blr, options);
        var opts = gbakSharedBits(options);
        if (ignorechecksums)
          opts = opts | const_1.default.isc_spb_bkp_ignore_checksums;
        if (ignorelimbo)
          opts = opts | const_1.default.isc_spb_bkp_ignore_limbo;
        if (metadataonly)
          opts = opts | const_1.default.isc_spb_bkp_metadata_only;
        if (nogarbagecollect)
          opts = opts | const_1.default.isc_spb_bkp_no_garbage_collect;
        if (olddescriptions)
          opts = opts | const_1.default.isc_spb_bkp_old_descriptions;
        if (nontransportable)
          opts = opts | const_1.default.isc_spb_bkp_non_transportable;
        if (convert)
          opts = opts | const_1.default.isc_spb_bkp_convert;
        if (expand)
          opts = opts | const_1.default.isc_spb_bkp_expand;
        if (notriggers)
          opts = opts | const_1.default.isc_spb_bkp_no_triggers;
        if (zip)
          opts = opts | const_1.default.isc_spb_bkp_zip;
        if (opts)
          blr.addByteInt32(const_1.default.isc_spb_options, opts);
        if (verbose)
          blr.addByte(const_1.default.isc_spb_verbose);
        var self = this;
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(options.optread, options.buffersize, callback);
        });
      }
      nbackup(options, callback) {
        var dbpath = options.database || this.connection.options.filename || this.connection.options.database;
        var bckfile = options.backupfile || options.file || null;
        var level = options.level || 0;
        var notriggers = options.notriggers || false;
        var direct = options.direct || "on";
        if (dbpath == null || dbpath.length === 0) {
          (0, callback_1.doError)(new Error("No database specified"), callback);
          return;
        }
        if (bckfile == null || bckfile.length === 0) {
          (0, callback_1.doError)(new Error("No backup path specified"), callback);
          return;
        }
        var blr = this.connection._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_nbak);
        blr.addString2(const_1.default.isc_spb_dbname, dbpath, const_1.default.DEFAULT_ENCODING);
        blr.addString2(const_1.default.isc_spb_nbk_file, bckfile, const_1.default.DEFAULT_ENCODING);
        blr.addByteInt32(const_1.default.isc_spb_nbk_level, level);
        blr.addString2(const_1.default.isc_spb_nbk_direct, direct, const_1.default.DEFAULT_ENCODING);
        var opts = 0;
        if (notriggers)
          opts = opts | const_1.default.isc_spb_nbk_no_triggers;
        blr.addByteInt32(const_1.default.isc_spb_options, opts);
        var self = this;
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(options.optread, options.buffersize, callback);
        });
      }
      restore(options, callback) {
        var rawBckfiles = options.backupfiles || options.files || null;
        var bckfiles = rawBckfiles ? Array.isArray(rawBckfiles) ? rawBckfiles : [rawBckfiles] : null;
        var dbfile = options.database || this.connection.options.filename || this.connection.options.database;
        ;
        var verbose = options.verbose || false;
        var cachebuffers = options.cachebuffers || 2048;
        var pagesize = options.pagesize || 4096;
        var readonly = options.readonly || false;
        var deactivateindexes = options.deactivateindexes || false;
        var noshadow = options.noshadow || false;
        var novalidity = options.novalidity || false;
        var individualcommit = options.individualcommit ?? true;
        var replace = options.replace || false;
        var create = options.create ?? true;
        var useallspace = options.useallspace || false;
        var metadataonly = options.metadataonly || false;
        var fixfssdata = options.fixfssdata || null;
        var fixfssmetadata = options.fixfssmetadata || null;
        if (bckfiles == null || bckfiles.length === 0) {
          (0, callback_1.doError)(new Error("No backup file specified"), callback);
          return;
        }
        if (dbfile == null || dbfile.length === 0) {
          (0, callback_1.doError)(new Error("No database path specified"), callback);
          return;
        }
        var blr = this.connection._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_restore);
        for (var i = 0; i < bckfiles.length; i++) {
          blr.addString2(const_1.default.isc_spb_bkp_file, bckfiles[i], const_1.default.DEFAULT_ENCODING);
        }
        blr.addString2(const_1.default.isc_spb_dbname, dbfile, const_1.default.DEFAULT_ENCODING);
        blr.addByte(const_1.default.isc_spb_res_buffers);
        blr.addInt32(cachebuffers);
        blr.addByte(const_1.default.isc_spb_res_page_size);
        blr.addInt32(pagesize);
        blr.addByte(const_1.default.isc_spb_res_access_mode);
        if (readonly)
          blr.addByte(const_1.default.isc_spb_prp_am_readonly);
        else
          blr.addByte(const_1.default.isc_spb_prp_am_readwrite);
        if (fixfssdata)
          blr.addString2(const_1.default.isc_spb_res_fix_fss_data, fixfssdata, const_1.default.DEFAULT_ENCODING);
        if (fixfssmetadata)
          blr.addString2(const_1.default.isc_spb_res_fix_fss_metadata, fixfssmetadata, const_1.default.DEFAULT_ENCODING);
        addGbakSharedItems(blr, options);
        if (options.tsmappingfile)
          blr.addString2(const_1.default.isc_spb_res_ts_mapping_file, options.tsmappingfile, const_1.default.DEFAULT_ENCODING);
        if (options.tspaths) {
          for (var tsName of Object.keys(options.tspaths)) {
            blr.addString2(const_1.default.isc_spb_res_ts_path, tsName, const_1.default.DEFAULT_ENCODING);
            blr.addString2(const_1.default.isc_spb_res_ts_path, options.tspaths[tsName], const_1.default.DEFAULT_ENCODING);
          }
        }
        var opts = gbakSharedBits(options);
        if (deactivateindexes)
          opts = opts | const_1.default.isc_spb_res_deactivate_idx;
        if (noshadow)
          opts = opts | const_1.default.isc_spb_res_no_shadow;
        if (novalidity)
          opts = opts | const_1.default.isc_spb_res_no_validity;
        if (individualcommit)
          opts = opts | const_1.default.isc_spb_res_one_at_a_time;
        if (replace)
          opts = opts | const_1.default.isc_spb_res_replace;
        if (create)
          opts = opts | const_1.default.isc_spb_res_create;
        if (useallspace)
          opts = opts | const_1.default.isc_spb_res_use_all_space;
        if (metadataonly)
          opts = opts | const_1.default.isc_spb_res_metadata_only;
        if (options.tsoriginalpaths)
          opts = opts | const_1.default.isc_spb_res_ts_org_paths;
        if (opts)
          blr.addByteInt32(const_1.default.isc_spb_options, opts);
        if (verbose)
          blr.addByte(const_1.default.isc_spb_verbose);
        var self = this;
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(options.optread, options.buffersize, callback);
        });
      }
      nrestore(options, callback) {
        var rawBckfiles = options.backupfiles || options.files || null;
        var bckfiles = rawBckfiles ? Array.isArray(rawBckfiles) ? rawBckfiles : [rawBckfiles] : null;
        var dbpath = options.database || this.connection.options.filename || this.connection.options.database;
        if (bckfiles == null || bckfiles.length === 0) {
          (0, callback_1.doError)(new Error("No backup file specified"), callback);
          return;
        }
        if (dbpath == null || bckfiles.length === 0) {
          (0, callback_1.doError)(new Error("No database path specified"), callback);
          return;
        }
        var blr = this.connection._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_nrest);
        for (var i = 0; i < bckfiles.length; i++) {
          blr.addString2(const_1.default.isc_spb_nbk_file, bckfiles[i], const_1.default.DEFAULT_ENCODING);
        }
        blr.addString2(const_1.default.isc_spb_dbname, dbpath, const_1.default.DEFAULT_ENCODING);
        var self = this;
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(options.optread, options.buffersize, callback);
        });
      }
      _fixpropertie(options, callback) {
        var dbpath = options.database || this.connection.options.filename || this.connection.options.database;
        var dialect = options.dialect || null;
        var sweep = options.sweepinterval || null;
        var pagebuffers = options.nbpagebuffers || null;
        var online = options.bringonline || false;
        var shutdown = options.shutdown != null ? options.shutdown : null;
        var shutdowndelay = options.shutdowndelay || 0;
        var shutdownmode = options.shutdownmode;
        var shadow = options.activateshadow || false;
        var forcewrite = options.forcewrite;
        var reservespace = options.reservespace;
        var accessmode = options.accessmode;
        if (dbpath == null || dbpath.length === 0) {
          (0, callback_1.doError)(new Error("No database specified"), callback);
          return;
        }
        var blr = this.connection._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_properties);
        blr.addString2(const_1.default.isc_spb_dbname, dbpath, const_1.default.DEFAULT_ENCODING);
        if (dialect)
          blr.addByteInt32(const_1.default.isc_spb_prp_set_sql_dialect, dialect);
        if (sweep)
          blr.addByteInt32(const_1.default.isc_spb_prp_sweep_interval, sweep);
        if (pagebuffers)
          blr.addByteInt32(const_1.default.isc_spb_prp_page_buffers, pagebuffers);
        if (shutdown != null) {
          if (shutdownmode != null) {
            if (SHUTDOWNEX_KIND[shutdown] === void 0) {
              (0, callback_1.doError)(new Error("Invalid shutdown kind"), callback);
              return;
            }
            if (SHUTDOWNEX_MODE[shutdownmode] === void 0) {
              (0, callback_1.doError)(new Error("Invalid shutdown mode"), callback);
              return;
            }
            blr.addBytes([const_1.default.isc_spb_prp_shutdown_mode, SHUTDOWNEX_MODE[shutdownmode]]);
            blr.addByteInt32(SHUTDOWNEX_KIND[shutdown], shutdowndelay);
          } else {
            blr.addByteInt32(SHUTDOWN_KIND[shutdown], shutdowndelay);
          }
        }
        if (forcewrite)
          blr.addBytes([const_1.default.isc_spb_prp_write_mode, const_1.default.isc_spb_prp_wm_sync]);
        if (forcewrite === false)
          blr.addBytes([const_1.default.isc_spb_prp_write_mode, const_1.default.isc_spb_prp_wm_async]);
        if (accessmode === 1)
          blr.addBytes([const_1.default.isc_spb_prp_access_mode, const_1.default.isc_spb_prp_am_readwrite]);
        if (accessmode === 0)
          blr.addBytes([const_1.default.isc_spb_prp_access_mode, const_1.default.isc_spb_prp_am_readonly]);
        if (reservespace)
          blr.addBytes([const_1.default.isc_spb_prp_reserve_space, const_1.default.isc_spb_prp_res]);
        if (reservespace != null && !reservespace)
          blr.addBytes([const_1.default.isc_spb_prp_reserve_space, const_1.default.isc_spb_prp_res_use_full]);
        var opts = 0;
        if (shadow)
          opts = opts | const_1.default.isc_spb_prp_activate;
        if (online)
          opts = opts | const_1.default.isc_spb_prp_db_online;
        if (opts)
          blr.addByteInt32(const_1.default.isc_spb_options, opts);
        var self = this;
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(options.optread, options.buffersize, callback);
        });
      }
      setDialect(db, dialect, callback) {
        this._fixpropertie({ database: db, dialect }, callback);
      }
      setSweepinterval(db, sweepinterval, callback) {
        this._fixpropertie({ database: db, sweepinterval }, callback);
      }
      setCachebuffer(db, nbpages, callback) {
        this._fixpropertie({ database: db, nbpagebuffers: nbpages }, callback);
      }
      BringOnline(db, callback) {
        this._fixpropertie({ database: db, bringonline: true }, callback);
      }
      Shutdown(db, kind, delay, mode, callback) {
        var resolvedMode;
        var resolvedCb = callback;
        if (typeof mode === "function") {
          resolvedCb = mode;
          resolvedMode = void 0;
        } else {
          resolvedMode = mode;
        }
        this._fixpropertie({ database: db, shutdown: kind, shutdowndelay: delay, shutdownmode: resolvedMode }, resolvedCb);
      }
      setShadow(db, val, callback) {
        this._fixpropertie({ database: db, activateshadow: val }, callback);
      }
      setForcewrite(db, val, callback) {
        this._fixpropertie({ database: db, forcewrite: val }, callback);
      }
      setReservespace(db, val, callback) {
        this._fixpropertie({ database: db, reservespace: val }, callback);
      }
      setReadonlyMode(db, callback) {
        this._fixpropertie({ database: db, accessmode: 0 }, callback);
      }
      setReadwriteMode(db, callback) {
        this._fixpropertie({ database: db, accessmode: 1 }, callback);
      }
      validate(options, callback) {
        var dbpath = options.database || this.connection.options.filename || this.connection.options.database;
        var checkdb = options.checkdb || false;
        var ignorechecksums = options.ignorechecksums || false;
        var killshadows = options.killshadows || false;
        var mend = options.mend || false;
        var validate = options.validate || false;
        var full = options.full || false;
        var sweep = options.sweep || false;
        var listlimbo = options.listlimbo || false;
        var icu = options.icu || false;
        if (dbpath == null || dbpath.length === 0) {
          (0, callback_1.doError)(new Error("No database specified"), callback);
          return;
        }
        var blr = this.connection._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_repair);
        blr.addString2(const_1.default.isc_spb_dbname, dbpath, const_1.default.DEFAULT_ENCODING);
        var opts = 0;
        if (checkdb)
          opts = opts | const_1.default.isc_spb_rpr_check_db;
        if (ignorechecksums)
          opts = opts | const_1.default.isc_spb_rpr_ignore_checksum;
        if (killshadows)
          opts = opts | const_1.default.isc_spb_rpr_kill_shadows;
        if (mend)
          opts = opts | const_1.default.isc_spb_rpr_mend_db;
        if (validate)
          opts = opts | const_1.default.isc_spb_rpr_validate_db;
        if (full)
          opts = opts | const_1.default.isc_spb_rpr_full;
        if (sweep)
          opts = opts | const_1.default.isc_spb_rpr_sweep_db;
        if (listlimbo)
          opts = opts | const_1.default.isc_spb_rpr_list_limbo_trans;
        if (icu)
          opts = opts | const_1.default.isc_spb_rpr_icu;
        blr.addByteInt32(const_1.default.isc_spb_options, opts);
        var self = this;
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(options.optread, options.buffersize, callback);
        });
      }
      commit(db, transactid, callback) {
        var dbpath = db || this.connection.options.filename || this.connection.options.database;
        if (dbpath == null || dbpath.length === 0) {
          (0, callback_1.doError)(new Error("No database specified"), callback);
          return;
        }
        var blr = this.connection._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_repair);
        blr.addString2(const_1.default.isc_spb_dbname, dbpath, const_1.default.DEFAULT_ENCODING);
        blr.addByteInt32(const_1.default.isc_spb_rpr_commit_trans, transactid);
        var self = this;
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(null, null, callback);
        });
      }
      rollback(db, transactid, callback) {
        var dbpath = db || this.connection.options.filename || this.connection.options.database;
        if (dbpath == null || dbpath.length === 0) {
          (0, callback_1.doError)(new Error("No database specified"), callback);
          return;
        }
        var blr = this.connection._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_repair);
        blr.addString2(const_1.default.isc_spb_dbname, dbpath, const_1.default.DEFAULT_ENCODING);
        blr.addByteInt32(const_1.default.isc_spb_rpr_rollback_trans, transactid);
        var self = this;
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(null, null, callback);
        });
      }
      recover(db, transactid, callback) {
        var dbpath = db || this.connection.options.filename || this.connection.options.database;
        if (dbpath == null || dbpath.length === 0) {
          (0, callback_1.doError)(new Error("No database specified"), callback);
          return;
        }
        var blr = this.connection._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_repair);
        blr.addString2(const_1.default.isc_spb_dbname, dbpath, const_1.default.DEFAULT_ENCODING);
        blr.addByteInt32(const_1.default.isc_spb_rpr_recover_two_phase, transactid);
        var self = this;
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(null, null, callback);
        });
      }
      getStats(options, callback) {
        var dbpath = options.database || this.connection.options.filename || this.connection.options.database;
        var record = options.record || false;
        var nocreation = options.nocreation || false;
        var tables = options.tables || false;
        var pages = options.pages || false;
        var header = options.header || false;
        var indexes = options.indexes || false;
        var tablesystem = options.tablesystem || false;
        var encryption = options.encryption || false;
        var objects = options.objects || null;
        if (dbpath == null || dbpath.length === 0) {
          (0, callback_1.doError)(new Error("No database specified"), callback);
          return;
        }
        var blr = this.connection._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_db_stats);
        blr.addString2(const_1.default.isc_spb_dbname, dbpath, const_1.default.DEFAULT_ENCODING);
        var opts = 0;
        if (record)
          opts = opts | const_1.default.isc_spb_sts_record_versions;
        if (nocreation)
          opts = opts | const_1.default.isc_spb_sts_nocreation;
        if (tables)
          opts = opts | const_1.default.isc_spb_sts_table;
        if (pages)
          opts = opts | const_1.default.isc_spb_sts_data_pages;
        if (header)
          opts = opts | const_1.default.isc_spb_sts_hdr_pages;
        if (indexes)
          opts = opts | const_1.default.isc_spb_sts_idx_pages;
        if (tablesystem)
          opts = opts | const_1.default.isc_spb_sts_sys_relations;
        if (encryption)
          opts = opts | const_1.default.isc_spb_sts_encryption;
        if (options.tablespace === true)
          opts = opts | const_1.default.isc_spb_sts_user_tablespaces;
        if (opts)
          blr.addByteInt32(const_1.default.isc_spb_options, opts);
        var named = [
          [const_1.default.isc_spb_sts_table_name, toList(options.table)],
          [const_1.default.isc_spb_sts_schema, toList(options.schema)],
          [const_1.default.isc_spb_sts_tablespace, typeof options.tablespace === "boolean" ? [] : toList(options.tablespace)]
        ];
        for (var n = 0; n < named.length; n++) {
          for (var k = 0; k < named[n][1].length; k++)
            blr.addString2(named[n][0], named[n][1][k], const_1.default.DEFAULT_ENCODING);
        }
        if (objects)
          blr.addString2(const_1.default.isc_spb_command_line, objects, const_1.default.DEFAULT_ENCODING);
        var self = this;
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(options.optread, options.buffersize, callback);
        });
      }
      getLog(options, callback) {
        var self = this;
        var blr = this.connection._blr;
        var optread = options.optread || "byline";
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_get_fb_log);
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(optread, options.buffersize, callback);
        });
      }
      getUsers(username, callback) {
        var self = this;
        var blr = this.connection._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_display_user);
        if (username)
          blr.addString2(const_1.default.isc_spb_sec_username, username, const_1.default.DEFAULT_ENCODING);
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self.readusers({}, callback);
        });
      }
      addUser(username, password, options, callback) {
        var opts = options || {};
        var rolename = opts.rolename || null;
        var groupname = opts.groupname || null;
        var firsname = opts.firstname || null;
        var middlename = opts.middlename || null;
        var lastname = opts.lastname || null;
        var userid = opts.userid || null;
        var groupid = opts.groupid || null;
        var admin = opts.admin || null;
        var blr = this.connection._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_add_user);
        blr.addString2(const_1.default.isc_spb_sec_username, username, const_1.default.DEFAULT_ENCODING);
        blr.addString2(const_1.default.isc_spb_sec_password, password, const_1.default.DEFAULT_ENCODING);
        if (rolename)
          blr.addString2(const_1.default.isc_dpb_sql_role_name, rolename, const_1.default.DEFAULT_ENCODING);
        if (groupname)
          blr.addString2(const_1.default.isc_spb_sec_groupname, groupname, const_1.default.DEFAULT_ENCODING);
        if (firsname)
          blr.addString2(const_1.default.isc_spb_sec_firstname, firsname, const_1.default.DEFAULT_ENCODING);
        if (middlename)
          blr.addString2(const_1.default.isc_spb_sec_middlename, middlename, const_1.default.DEFAULT_ENCODING);
        if (lastname)
          blr.addString2(const_1.default.isc_spb_sec_lastname, lastname, const_1.default.DEFAULT_ENCODING);
        if (userid != null)
          blr.addByteInt32(const_1.default.isc_spb_sec_userid, userid);
        if (groupid != null)
          blr.addByteInt32(const_1.default.isc_spb_sec_groupid, groupid);
        if (admin != null)
          blr.addByteInt32(const_1.default.isc_spb_sec_admin, admin);
        var self = this;
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(opts.optread, opts.buffersize, callback);
        });
      }
      editUser(username, options, callback) {
        var rolename = options.rolename || null;
        var groupname = options.groupname || null;
        var firsname = options.firstname || null;
        var middlename = options.middlename || null;
        var lastname = options.lastname || null;
        var userid = options.userid || null;
        var groupid = options.groupid || null;
        var admin = options.admin || null;
        var password = options.password || null;
        var blr = this.connection._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_modify_user);
        blr.addString2(const_1.default.isc_spb_sec_username, username, const_1.default.DEFAULT_ENCODING);
        if (password)
          blr.addString2(const_1.default.isc_spb_sec_password, password, const_1.default.DEFAULT_ENCODING);
        if (rolename)
          blr.addString2(const_1.default.isc_dpb_sql_role_name, rolename, const_1.default.DEFAULT_ENCODING);
        if (groupname)
          blr.addString2(const_1.default.isc_spb_sec_groupname, groupname, const_1.default.DEFAULT_ENCODING);
        if (firsname)
          blr.addString2(const_1.default.isc_spb_sec_firstname, firsname, const_1.default.DEFAULT_ENCODING);
        if (middlename)
          blr.addString2(const_1.default.isc_spb_sec_middlename, middlename, const_1.default.DEFAULT_ENCODING);
        if (lastname)
          blr.addString2(const_1.default.isc_spb_sec_lastname, lastname, const_1.default.DEFAULT_ENCODING);
        if (userid != null)
          blr.addByteInt32(const_1.default.isc_spb_sec_userid, userid);
        if (groupid != null)
          blr.addByteInt32(const_1.default.isc_spb_sec_groupid, groupid);
        if (admin != null)
          blr.addByteInt32(const_1.default.isc_spb_sec_admin, admin);
        var self = this;
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(options.optread, options.buffersize, callback);
        });
      }
      removeUser(username, rolename, callback) {
        var blr = this.connection._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_delete_user);
        blr.addString2(const_1.default.isc_spb_sec_username, username, const_1.default.DEFAULT_ENCODING);
        if (rolename)
          blr.addString2(const_1.default.isc_dpb_sql_role_name, rolename, const_1.default.DEFAULT_ENCODING);
        var self = this, options = {};
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(options.optread, options.buffersize, callback);
        });
      }
      getFbserverInfos(infos, options, callback) {
        var buffersize = options.buffersize || 2048;
        var timeout = options.timeout || 1;
        var opts = {
          "dbinfo": const_1.default.isc_info_svc_svr_db_info,
          "fbconfig": const_1.default.isc_info_svc_get_config,
          "svcversion": const_1.default.isc_info_svc_version,
          "fbversion": const_1.default.isc_info_svc_server_version,
          "fbimplementation": const_1.default.isc_info_svc_implementation,
          "fbcapatibilities": const_1.default.isc_info_svc_capabilities,
          "pathsecuritydb": const_1.default.isc_info_svc_user_dbpath,
          "fbenv": const_1.default.isc_info_svc_get_env,
          "fbenvlock": const_1.default.isc_info_svc_get_env_lock,
          "fbenvmsg": const_1.default.isc_info_svc_get_env_msg
        };
        var infosMap = infos;
        var tops = [], empty = isEmpty(infosMap);
        for (let popts in opts)
          if (empty || infosMap[popts])
            tops.push(opts[popts]);
        var self = this;
        this.connection.svcquery(tops, buffersize, timeout, function(err, data) {
          if (err || !data || !data.buffer) {
            (0, callback_1.doError)(new Error(err ? String(err) : "Bad query return"), callback);
            return;
          }
          self._processquery(data.buffer, callback);
        });
      }
      startTrace(options, callback) {
        var self = this;
        var blr = this.connection._blr;
        var configfile = options.configfile || "";
        var tracename = options.tracename || "";
        if (configfile.length === 0) {
          (0, callback_1.doError)(new Error("No config filename specified"), callback);
          return;
        }
        if (tracename.length === 0) {
          (0, callback_1.doError)(new Error("No tracename specified"), callback);
          return;
        }
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_trace_start);
        blr.addString2(const_1.default.isc_spb_trc_cfg, configfile, const_1.default.DEFAULT_ENCODING);
        blr.addString2(const_1.default.isc_spb_trc_name, tracename, const_1.default.DEFAULT_ENCODING);
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(options.optread, options.buffersize, callback);
        });
      }
      suspendTrace(options, callback) {
        var self = this;
        var blr = this.connection._blr;
        var traceid = options.traceid || null;
        if (traceid == null) {
          (0, callback_1.doError)(new Error("No traceid specified"), callback);
          return;
        }
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_trace_suspend);
        blr.addByteInt32(const_1.default.isc_spb_trc_id, traceid);
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(options.optread, options.buffersize, callback);
        });
      }
      resumeTrace(options, callback) {
        var self = this;
        var blr = this.connection._blr;
        var traceid = options.traceid || null;
        if (traceid == null) {
          (0, callback_1.doError)(new Error("No traceid specified"), callback);
          return;
        }
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_trace_resume);
        blr.addByteInt32(const_1.default.isc_spb_trc_id, traceid);
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(options.optread, options.buffersize, callback);
        });
      }
      stopTrace(options, callback) {
        var self = this;
        var blr = this.connection._blr;
        var traceid = options.traceid || null;
        if (traceid == null) {
          (0, callback_1.doError)(new Error("No traceid specified"), callback);
          return;
        }
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_trace_stop);
        blr.addByteInt32(const_1.default.isc_spb_trc_id, traceid);
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(options.optread, options.buffersize, callback);
        });
      }
      getTraceList(options, callback) {
        var self = this;
        var blr = this.connection._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_action_svc_trace_list);
        this.connection.svcstart(blr, function(err) {
          if (err) {
            (0, callback_1.doError)(new Error(String(err)), callback);
            return;
          }
          self._createOutputStream(options.optread, options.buffersize, callback);
        });
      }
      readline(options, callback) {
        var buffersize = options.buffersize || 2048;
        var timeout = options.timeout || 60;
        var self = this;
        this.connection.svcquery([const_1.default.isc_info_svc_line], buffersize, timeout, function(err, data) {
          if (err || !data || !data.buffer) {
            (0, callback_1.doError)(new Error(err ? String(err) : "Bad query return"), callback);
            return;
          }
          self._processquery(data.buffer, callback);
        });
      }
      readeof(options, callback) {
        var buffersize = options.buffersize || 8 * 1024;
        var timeout = options.timeout || 60;
        var self = this;
        this.connection.svcquery([const_1.default.isc_info_svc_to_eof], buffersize, timeout, function(err, data) {
          if (err || !data || !data.buffer) {
            (0, callback_1.doError)(new Error(err ? String(err) : "Bad query return"), callback);
            return;
          }
          self._processquery(data.buffer, callback);
        });
      }
      hasRunningAction(options, callback) {
        var buffersize = options.buffersize || 2048;
        var timeout = options.timeout || 60;
        var self = this;
        this.connection.svcquery([const_1.default.isc_info_svc_running], buffersize, timeout, function(err, data) {
          if (err || !data || !data.buffer) {
            (0, callback_1.doError)(new Error(err ? String(err) : "Bad query return"), callback);
            return;
          }
          self._processquery(data.buffer, callback);
        });
      }
      readusers(options, callback) {
        var buffersize = options.buffersize || 2048;
        var timeout = options.timeout || 60;
        var self = this;
        this.connection.svcquery([const_1.default.isc_info_svc_get_users], buffersize, timeout, function(err, data) {
          if (err || !data || !data.buffer) {
            (0, callback_1.doError)(new Error(err ? String(err) : "Bad query return"), callback);
            return;
          }
          self._processquery(data.buffer, callback);
        });
      }
      readlimbo(options, callback) {
        var buffersize = options.buffersize || 2048;
        var timeout = options.timeout || 60;
        var self = this;
        this.connection.svcquery([const_1.default.isc_info_svc_limbo_trans], buffersize, timeout, function(err, data) {
          if (err || !data || !data.buffer) {
            (0, callback_1.doError)(new Error(err ? String(err) : "Bad query return"), callback);
            return;
          }
          self._processquery(data.buffer, callback);
        });
      }
      /* Promise / async-await API — wrappers over the callback methods above. */
      detachAsync(force) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.detach(cb, force);
        });
      }
      backupAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.backup(options, cb);
        });
      }
      nbackupAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.nbackup(options, cb);
        });
      }
      restoreAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.restore(options, cb);
        });
      }
      nrestoreAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.nrestore(options, cb);
        });
      }
      setDialectAsync(db, dialect) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.setDialect(db, dialect, cb);
        });
      }
      setSweepintervalAsync(db, sweepinterval) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.setSweepinterval(db, sweepinterval, cb);
        });
      }
      setCachebufferAsync(db, nbpages) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.setCachebuffer(db, nbpages, cb);
        });
      }
      BringOnlineAsync(db) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.BringOnline(db, cb);
        });
      }
      ShutdownAsync(db, kind, delay, mode) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.Shutdown(db, kind, delay, mode, cb);
        });
      }
      setShadowAsync(db, val) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.setShadow(db, val, cb);
        });
      }
      setForcewriteAsync(db, val) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.setForcewrite(db, val, cb);
        });
      }
      setReservespaceAsync(db, val) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.setReservespace(db, val, cb);
        });
      }
      setReadonlyModeAsync(db) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.setReadonlyMode(db, cb);
        });
      }
      setReadwriteModeAsync(db) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.setReadwriteMode(db, cb);
        });
      }
      validateAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.validate(options, cb);
        });
      }
      commitAsync(db, transactid) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.commit(db, transactid, cb);
        });
      }
      rollbackAsync(db, transactid) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.rollback(db, transactid, cb);
        });
      }
      recoverAsync(db, transactid) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.recover(db, transactid, cb);
        });
      }
      getStatsAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.getStats(options, cb);
        });
      }
      getLogAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.getLog(options, cb);
        });
      }
      getUsersAsync(username) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.getUsers(username === void 0 ? null : username, cb);
        });
      }
      addUserAsync(username, password, options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.addUser(username, password, options, cb);
        });
      }
      editUserAsync(username, options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.editUser(username, options, cb);
        });
      }
      removeUserAsync(username, rolename) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.removeUser(username, rolename === void 0 ? null : rolename, cb);
        });
      }
      getFbserverInfosAsync(infos, options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.getFbserverInfos(infos || {}, options || {}, cb);
        });
      }
      startTraceAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.startTrace(options, cb);
        });
      }
      suspendTraceAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.suspendTrace(options, cb);
        });
      }
      resumeTraceAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.resumeTrace(options, cb);
        });
      }
      stopTraceAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.stopTrace(options, cb);
        });
      }
      getTraceListAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.getTraceList(options || {}, cb);
        });
      }
      readlineAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.readline(options || {}, cb);
        });
      }
      readeofAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.readeof(options || {}, cb);
        });
      }
      hasRunningActionAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.hasRunningAction(options || {}, cb);
        });
      }
      readusersAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.readusers(options || {}, cb);
        });
      }
      readlimboAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.readlimbo(options || {}, cb);
        });
      }
    };
    module2.exports = ServiceManager;
  }
});

// node_modules/node-firebird/lib/sql-template.js
var require_sql_template = __commonJS({
  "node_modules/node-firebird/lib/sql-template.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.SqlQuery = exports2.SqlIdentifier = void 0;
    exports2.quoteIdentifier = quoteIdentifier;
    exports2.makeSqlTag = makeSqlTag;
    var SqlIdentifier = class {
      constructor(name) {
        this.name = name;
      }
    };
    exports2.SqlIdentifier = SqlIdentifier;
    function quoteIdentifier(name) {
      return String(name).split(".").map((part) => '"' + part.replace(/"/g, '""') + '"').join(".");
    }
    function compile(strings, values, active) {
      let text = "";
      const params = [];
      for (let i = 0; i < strings.length; i++) {
        text += strings[i];
        if (i >= values.length) {
          continue;
        }
        const value = values[i];
        if (value instanceof SqlIdentifier) {
          text += quoteIdentifier(value.name);
        } else if (value instanceof SqlQuery) {
          active = active || /* @__PURE__ */ new Set();
          if (active.has(value)) {
            throw new Error("circular sql fragment: a query is embedded (transitively) inside itself");
          }
          active.add(value);
          const inner = compile(value.strings, value.values, active);
          active.delete(value);
          text += inner.text;
          params.push(...inner.params);
        } else if (Array.isArray(value)) {
          if (!value.length) {
            throw new Error('cannot interpolate an empty array (would compile to invalid SQL like "IN ()")');
          }
          text += value.map(() => "?").join(", ");
          params.push(...value);
        } else {
          text += "?";
          params.push(value);
        }
      }
      return { text, params };
    }
    var SqlQuery = class {
      constructor(executor, strings, values) {
        this.executor = executor;
        this.strings = strings;
        this.values = values;
      }
      /** The compiled SQL text (`?` placeholders) and parameter array. */
      toQuery() {
        return compile(this.strings, this.values);
      }
      /**
       * Attach per-query options (timeout, signal, nestTables, …). Must be
       * called before the query executes — options attached afterwards would
       * be silently ignored, so that throws instead.
       */
      options(queryOptions) {
        if (this.executed) {
          throw new Error("sql query already executed \u2014 call .options() before awaiting it");
        }
        this.queryOptions = { ...this.queryOptions, ...queryOptions };
        return this;
      }
      /** Execute resolving the full { rows, fields, affectedRows, … } result. */
      withMeta() {
        return this.run(true);
      }
      /**
       * A query executes exactly once, in the shape of its first consumer
       * (plain rows via then/await, or the full result via withMeta).
       * Consuming it again in the OTHER shape cannot be honoured from the
       * cached promise, so it throws rather than silently returning the
       * wrong shape.
       */
      run(withMeta) {
        if (this.executed) {
          if (withMeta !== this.executedMeta) {
            throw new Error(this.executedMeta ? "sql query already executed via .withMeta() \u2014 await that result instead of the query" : "sql query already executed as plain rows \u2014 call .withMeta() first, or build a new query");
          }
          return this.executed;
        }
        this.executedMeta = withMeta;
        const { text, params } = compile(this.strings, this.values);
        const options = withMeta ? { ...this.queryOptions, withMeta: true } : this.queryOptions;
        this.executed = this.executor(text, params, options);
        return this.executed;
      }
      then(onfulfilled, onrejected) {
        return this.run(false).then(onfulfilled, onrejected);
      }
      catch(onrejected) {
        return this.then(void 0, onrejected);
      }
      finally(onfinally) {
        return this.run(false).finally(onfinally);
      }
    };
    exports2.SqlQuery = SqlQuery;
    function makeSqlTag(executor) {
      return function sql(first, ...values) {
        if (Array.isArray(first) && Object.prototype.hasOwnProperty.call(first, "raw")) {
          return new SqlQuery(executor, first, values);
        }
        if (typeof first === "string") {
          return new SqlIdentifier(first);
        }
        throw new Error("sql must be used as a template tag (sql`...`) or called with an identifier string (sql('NAME'))");
      };
    }
  }
});

// node_modules/node-firebird/lib/wire/eventConnection.js
var require_eventConnection = __commonJS({
  "node_modules/node-firebird/lib/wire/eventConnection.js"(exports2, module2) {
    "use strict";
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    var net_1 = __importDefault(require("net"));
    var serialize_1 = require_serialize();
    var const_1 = __importDefault(require_const());
    var DEFAULT_ENCODING = "utf8";
    var EventChannel = class {
      constructor(conn) {
        this.conn = conn;
        this.emgr = null;
        this.eventcallback = null;
        this._isClosed = false;
        this._isOpened = true;
        this._intentionalClose = false;
      }
      /** Stop receiving events. The shared socket stays open for reuse. */
      release(callback) {
        this._isClosed = true;
        this._isOpened = false;
        this.eventcallback = null;
        this.conn.channels.delete(this);
        if (callback)
          process.nextTick(callback);
      }
      throwClosed(callback) {
        if (callback)
          callback(new Error("Event Connection is closed."));
        return this;
      }
    };
    var EventConnection = class {
      /**
       * Connect the auxiliary event channel: to host:port, or, when `path` is
       * given (main connection over a Unix domain socket), to that socket.
       */
      constructor(host, port, callback, db, path) {
        var self = this;
        this.db = db;
        this.emgr = null;
        this._isClosed = false;
        this._isOpened = false;
        this._connectSettled = false;
        this._terminalErrorReported = false;
        this._intentionalClose = false;
        this.channels = /* @__PURE__ */ new Set();
        this._socket = path ? net_1.default.createConnection({ path }) : net_1.default.createConnection(port, host);
        this._bind_events(path || host + ":" + port, callback);
        this.error = null;
        this.eventcallback = null;
      }
      _bind_events(target, callback) {
        var self = this;
        function finishConnect(err) {
          if (self._connectSettled)
            return;
          self._connectSettled = true;
          if (callback)
            callback(err);
        }
        function reportTerminalError(err) {
          if (self._terminalErrorReported)
            return;
          self._terminalErrorReported = true;
          const wasOpened = self._isOpened;
          self.error = err;
          self._isClosed = true;
          self._isOpened = false;
          if (!self._intentionalClose && !wasOpened) {
            finishConnect(err);
          } else if (!self._intentionalClose && self.channels.size > 0) {
            self._failChannels(err);
          } else if (!self._intentionalClose && self.eventcallback) {
            self.eventcallback(err);
          } else if (!self._intentionalClose && self.db && self.db.connection && typeof self.db.connection._emitError === "function") {
            self.db.connection._emitError(err);
          }
          if (!self._socket.destroyed)
            self._socket.destroy();
        }
        self._socket.on("close", function() {
          self._isClosed = true;
          if (!self._isOpened) {
            finishConnect(self.error || new Error(`Event connection to ${target} closed before connecting.`));
          } else if (!self._intentionalClose && (self.eventcallback || self._hasListeningChannel()) && !self._terminalErrorReported) {
            reportTerminalError(new Error(`Event connection to ${target} closed unexpectedly.`));
          }
          self._isOpened = false;
        });
        self._socket.on("error", function(e) {
          reportTerminalError(e);
        });
        self._socket.on("connect", function() {
          self._isClosed = false;
          self._isOpened = true;
          finishConnect();
        });
        self._socket.on("data", function(data) {
          var xdr, buf;
          if (!self._xdr) {
            xdr = new serialize_1.XdrReader(data);
          } else {
            xdr = self._xdr;
            delete self._xdr;
            buf = Buffer.alloc(data.length + xdr.buffer.length);
            xdr.buffer.copy(buf);
            data.copy(buf, xdr.buffer.length);
            xdr.buffer = buf;
          }
          var op_pos = xdr.pos;
          try {
            var tmp_event;
            while (xdr.pos < xdr.buffer.length) {
              op_pos = xdr.pos;
              do {
                var r = xdr.readInt();
              } while (r === const_1.default.op_dummy);
              switch (r) {
                case const_1.default.op_event:
                  xdr.readInt();
                  buf = xdr.readArray();
                  tmp_event = {};
                  var pos = 1;
                  while (pos < buf.length) {
                    var len = buf.readUInt8(pos++);
                    if (pos + len + 4 > buf.length)
                      throw new RangeError("Incomplete event payload");
                    var eventname = buf.toString(DEFAULT_ENCODING, pos, pos + len);
                    pos += len;
                    tmp_event[eventname] = buf.readInt32LE(pos);
                    pos += 4;
                  }
                  xdr.readInt64();
                  var event_id = xdr.readInt();
                  self._deliver(event_id, tmp_event);
                  break;
                default:
                  reportTerminalError(new Error("Unexpected event connection opcode: " + r));
                  return;
              }
            }
          } catch (err) {
            if (err instanceof RangeError) {
              xdr.buffer = xdr.buffer = xdr.buffer.slice(op_pos);
              xdr.pos = 0;
              self._xdr = xdr;
            } else {
              reportTerminalError(err instanceof Error ? err : new Error(String(err)));
            }
          }
        });
      }
      /** A new channel for one event manager on this shared connection. */
      openChannel() {
        const channel = new EventChannel(this);
        this.channels.add(channel);
        return channel;
      }
      /** Whether a new event manager can still use this connection. */
      isUsable() {
        return this._isOpened && !this._isClosed && !this._intentionalClose && !this._socket.destroyed;
      }
      /**
       * Close the shared socket (on detach). Channels still open are closed
       * without an error: their database connection is going away.
       */
      shutdown() {
        this._intentionalClose = true;
        for (const channel of this.channels) {
          channel._isClosed = true;
          channel._isOpened = false;
          channel.eventcallback = null;
        }
        this.channels.clear();
        if (!this._socket.destroyed)
          this._socket.end();
      }
      _hasListeningChannel() {
        for (const channel of this.channels) {
          if (channel.eventcallback)
            return true;
        }
        return false;
      }
      _failChannels(err) {
        for (const channel of Array.from(this.channels)) {
          const callback = channel.eventcallback;
          channel._isClosed = true;
          channel._isOpened = false;
          this.channels.delete(channel);
          if (callback)
            callback(err);
        }
      }
      /**
       * Hand an op_event to the manager it belongs to. Shared connections route
       * by event id (an id no channel owns belongs to a cancelled subscription
       * and is dropped); a connection used directly by one manager, without
       * channels, delivers everything to it.
       */
      _deliver(eventId, counts) {
        const targets = [];
        if (this.channels.size > 0) {
          for (const channel of this.channels) {
            if (channel.emgr && channel.emgr.eventid === eventId)
              targets.push(channel);
          }
        } else if (this.emgr) {
          targets.push(this);
        }
        for (const target of targets) {
          const emgr = target.emgr;
          const changed = [];
          for (const name in counts) {
            if ((emgr.events[name] || 0) !== counts[name])
              changed.push({ name, count: counts[name] });
          }
          if (!emgr._eventBaseline) {
            for (const name in counts) {
              if (Object.prototype.hasOwnProperty.call(emgr.events, name))
                emgr.events[name] = counts[name];
            }
          }
          if (target.eventcallback)
            target.eventcallback(null, { eventid: eventId, events: changed, counts });
        }
      }
      throwClosed(callback) {
        var err = new Error("Event Connection is closed.");
        if (callback)
          callback(err);
        return this;
      }
    };
    module2.exports = EventConnection;
  }
});

// node_modules/node-firebird/lib/wire/fbEventManager.js
var require_fbEventManager = __commonJS({
  "node_modules/node-firebird/lib/wire/fbEventManager.js"(exports2, module2) {
    "use strict";
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    var events_1 = __importDefault(require("events"));
    var callback_1 = require_callback();
    var FbEventManager = class extends events_1.default.EventEmitter {
      constructor(db, eventconnection, eventid, callback) {
        super();
        this.db = db;
        this.eventconnection = eventconnection;
        this.events = {};
        this.eventid = eventid;
        this._subscriptionVersion = 0;
        this._activeSubscriptionVersion = 0;
        this._hasActiveSubscription = false;
        this._baselinePending = false;
        this._eventBaseline = db.connection.options?.eventBaseline === true;
        this._baselineChangeInProgress = false;
        this._baselineCallbacks = [];
        this._hasQueuedBaseline = false;
        this._retiredEventIdLimit = 0;
        this._baselineCloseRequested = false;
        this._baselineCloseCallbacks = [];
        this._readySettled = false;
        this._terminalErrorReported = false;
        this._readyCallback = callback;
        this._createEventLoop();
        process.nextTick(() => this._finishReady());
      }
      on(event, listener) {
        return super.on(event, listener);
      }
      once(event, listener) {
        return super.once(event, listener);
      }
      _finishReady(err) {
        if (this._readySettled)
          return;
        this._readySettled = true;
        if (err)
          (0, callback_1.doError)(err, this._readyCallback);
        else
          this._readyCallback(null);
      }
      _handleAsyncError(err) {
        if (this._terminalErrorReported)
          return;
        this._terminalErrorReported = true;
        const error = err instanceof Error ? err : new Error(String(err));
        this._hasActiveSubscription = false;
        this._baselinePending = false;
        this._subscriptionVersion++;
        this.eventconnection._isClosed = true;
        this.eventconnection._isOpened = false;
        this.eventconnection.eventcallback = null;
        if (typeof this.eventconnection.release === "function") {
          this.eventconnection.release();
        } else if (this.eventconnection._socket && !this.eventconnection._socket.destroyed && typeof this.eventconnection._socket.destroy === "function") {
          this.eventconnection._socket.destroy();
        }
        if (!this._readySettled) {
          this._finishReady(error);
        } else if (this.listenerCount("error") > 0) {
          this.emit("error", error);
        } else if (this.db.connection && typeof this.db.connection._emitError === "function") {
          this.db.connection._emitError(error);
        }
      }
      /**
       * Returns a snapshot of the current state for debugging.
       * Useful for tracing the state machine during development.
       *
       * Stable states: 'IDLE', 'SUBSCRIBED', 'CLOSED'.
       * Transient states (SUBSCRIBING, CANCELLING, CLOSING) occur while waiting
       * for op_response on the main connection or for the socket to close; they
       * are not tracked with dedicated flags to keep the implementation simple,
       * but they can be inferred: if the socket is open and _hasActiveSubscription
       * disagrees with what the caller expects, a transitional operation is in
       * progress.
       *
       * @returns {{
       *   state: string,
       *   hasActiveSubscription: boolean,
       *   registeredEvents: Object,
       *   eventId: number,
       *   isEventConnectionOpen: boolean,
       *   isDatabaseConnectionClosed: boolean
       * }}
       */
      getState() {
        const evtConnOpen = this.eventconnection ? !this.eventconnection._isClosed : false;
        const dbConnClosed = this.db.connection ? this.db.connection._isClosed : true;
        let state;
        if (dbConnClosed || !evtConnOpen) {
          state = "CLOSED";
        } else if (this._hasActiveSubscription) {
          state = "SUBSCRIBED";
        } else {
          state = "IDLE";
        }
        return {
          state,
          hasActiveSubscription: this._hasActiveSubscription,
          registeredEvents: Object.assign({}, this.events),
          eventId: this.eventid,
          isEventConnectionOpen: evtConnOpen,
          isDatabaseConnectionClosed: dbConnClosed
        };
      }
      _createEventLoop() {
        var self = this;
        var cnx = this.db.connection;
        this.eventconnection.emgr = this;
        if (process.env.FIREBIRD_DEBUG) {
          console.log("[fb-debug] FbEventManager._createEventLoop: eventid=%d", self.eventid);
        }
        function loop() {
          if (!self._hasActiveSubscription || Object.keys(self.events).length === 0 || self._eventBaseline && self._activeSubscriptionVersion !== self._subscriptionVersion) {
            return;
          }
          const eventId = self.eventid;
          cnx.queEvents(self.events, eventId, function(err) {
            if (err && (!self._eventBaseline || !self._isRetiredEventId(eventId))) {
              self._handleAsyncError(err);
              return;
            }
          });
        }
        this.eventconnection.eventcallback = function(err, ret) {
          if (err || !ret) {
            self._handleAsyncError(err || new Error("Missing event packet"));
            return;
          }
          if (self.eventid !== ret.eventid) {
            if (self._eventBaseline && self._isRetiredEventId(ret.eventid))
              return;
            self._handleAsyncError(new Error("Bad eventid"));
            return;
          }
          if (self._eventBaseline && (self._baselineCloseRequested || !self._hasActiveSubscription || self._activeSubscriptionVersion !== self._subscriptionVersion || Object.keys(ret.counts).some((name) => !Object.prototype.hasOwnProperty.call(self.events, name)))) {
            return;
          }
          if (self._eventBaseline) {
            for (const [name, count] of Object.entries(ret.counts)) {
              self.events[name] = count;
            }
          }
          if (self._eventBaseline && self._baselinePending && self._hasActiveSubscription) {
            self._baselinePending = false;
            self.emit("baseline", Object.freeze({ ...self.events }));
          } else {
            ret.events.forEach(function(event) {
              self.emit("post_event", event.name, event.count);
            });
          }
          loop();
        };
      }
      _changeEvent(callback) {
        if (this._eventBaseline) {
          this._changeEventWithBaseline(callback);
          return;
        }
        var self = this;
        const changeVersion = ++self._subscriptionVersion;
        function subscribe() {
          if (Object.keys(self.events).length === 0) {
            self._hasActiveSubscription = false;
            self._baselinePending = false;
            callback(null);
            return;
          }
          self._hasActiveSubscription = true;
          self.db.connection.queEvents(self.events, self.eventid, function(err, ret) {
            if (err) {
              if (self._subscriptionVersion === changeVersion) {
                self._hasActiveSubscription = false;
                self._baselinePending = false;
              }
              (0, callback_1.doError)(err, callback);
              return;
            }
            callback(null, ret);
          });
        }
        if (self._hasActiveSubscription) {
          self.db.connection.closeEvents(this.eventid, function(err) {
            if (err) {
              (0, callback_1.doError)(err, callback);
              return;
            }
            self._hasActiveSubscription = false;
            subscribe();
          });
        } else {
          subscribe();
        }
      }
      _isRetiredEventId(eventId) {
        return eventId <= this._retiredEventIdLimit;
      }
      _changeEventWithBaseline(callback) {
        const cnx = this.db.connection;
        this._subscriptionVersion++;
        this._baselineCallbacks.push(callback);
        if (this._baselineChangeInProgress)
          return;
        this._baselineChangeInProgress = true;
        const finish = (err, ret) => {
          this._baselineChangeInProgress = false;
          if (this._baselineCloseRequested && !err)
            err = new Error("Event Connection is closed.");
          const callbacks = this._baselineCallbacks.splice(0);
          for (const done of callbacks) {
            if (err)
              (0, callback_1.doError)(err, done);
            else
              done(null, ret);
          }
          if (this._baselineCloseRequested) {
            this._baselineCloseRequested = false;
            const closeCallbacks = this._baselineCloseCallbacks.splice(0);
            this.close((closeError) => {
              for (const done of closeCallbacks)
                done(closeError);
            });
          }
        };
        const subscribe = () => {
          if (this._baselineCloseRequested) {
            finish(new Error("Event Connection is closed."));
            return;
          }
          if (Object.keys(this.events).length === 0) {
            this._hasActiveSubscription = false;
            this._baselinePending = false;
            finish(null);
            return;
          }
          if (this._hasQueuedBaseline)
            this.eventid = this.db.eventid++;
          this._hasQueuedBaseline = true;
          const version = this._subscriptionVersion;
          this._activeSubscriptionVersion = version;
          for (const name of Object.keys(this.events))
            this.events[name] = 0;
          this._baselinePending = true;
          this._hasActiveSubscription = true;
          cnx.queEvents(this.events, this.eventid, (err, ret) => {
            if (err) {
              this._hasActiveSubscription = false;
              this._baselinePending = false;
              finish(err);
            } else if (version !== this._subscriptionVersion) {
              cycle();
            } else {
              finish(null, ret);
            }
          });
        };
        const cycle = () => {
          if (!this._hasActiveSubscription) {
            subscribe();
            return;
          }
          const oldId = this.eventid;
          this._hasActiveSubscription = false;
          this._baselinePending = false;
          this._retiredEventIdLimit = Math.max(this._retiredEventIdLimit, oldId);
          cnx.closeEvents(oldId, (err) => {
            if (err)
              finish(err);
            else
              subscribe();
          });
        };
        cycle();
      }
      registerEvent(events, callback) {
        var self = this;
        if (self.db.connection._isClosed || self.eventconnection._isClosed || self._baselineCloseRequested)
          return self.eventconnection.throwClosed(callback);
        for (const event of events) {
          const byteLength = typeof event === "string" ? Buffer.byteLength(event, "utf8") : 0;
          if (byteLength < 1 || byteLength > 127)
            return (0, callback_1.doError)(new Error("Firebird event names must be between 1 and 127 UTF-8 bytes."), callback);
        }
        events.forEach((event) => self.events[event] = self.events[event] || 0);
        self._changeEvent(callback);
      }
      unregisterEvent(events, callback) {
        var self = this;
        if (self.db.connection._isClosed || self.eventconnection._isClosed || self._baselineCloseRequested)
          return self.eventconnection.throwClosed(callback);
        events.forEach(function(event) {
          delete self.events[event];
        });
        self._changeEvent(callback);
      }
      close(callback) {
        var self = this;
        if (self._eventBaseline && self._baselineChangeInProgress) {
          self._baselineCloseRequested = true;
          if (callback)
            self._baselineCloseCallbacks.push(callback);
          return;
        }
        if (process.env.FIREBIRD_DEBUG) {
          console.log("[fb-debug] FbEventManager.close() called, _hasActiveSubscription=%s eventid=%d", self._hasActiveSubscription, self.eventid);
        }
        self.eventconnection._intentionalClose = true;
        self.eventconnection.eventcallback = null;
        self._baselinePending = false;
        function endAndWaitForClose(cb) {
          if (typeof self.eventconnection.release === "function") {
            self.eventconnection.release(cb);
            return;
          }
          var sock = self.eventconnection && self.eventconnection._socket;
          if (!sock || sock.destroyed) {
            if (process.env.FIREBIRD_DEBUG) {
              console.log("[fb-debug] endAndWaitForClose: socket already destroyed, calling back immediately");
            }
            if (cb)
              cb();
            return;
          }
          var fired = false;
          var timer;
          function done(source) {
            if (!fired) {
              fired = true;
              clearTimeout(timer);
              if (process.env.FIREBIRD_DEBUG) {
                console.log("[fb-debug] endAndWaitForClose done() via %s, eventid=%d", source, self.eventid);
              }
              if (cb)
                cb();
            }
          }
          sock.once("close", function() {
            done("close-event");
          });
          if (process.env.FIREBIRD_DEBUG) {
            console.log("[fb-debug] endAndWaitForClose: calling sock.end(), eventid=%d sock.destroyed=%s", self.eventid, sock.destroyed);
          }
          sock.end();
          timer = setTimeout(function() {
            done("200ms-timer");
          }, 200);
        }
        if (!self._hasActiveSubscription) {
          endAndWaitForClose(callback);
          return;
        }
        self.db.connection.closeEvents(this.eventid, function(err) {
          if (err) {
            (0, callback_1.doError)(err, callback);
            return;
          }
          self._hasActiveSubscription = false;
          endAndWaitForClose(callback);
        });
      }
    };
    module2.exports = FbEventManager;
  }
});

// node_modules/node-firebird/lib/wire/query-stream.js
var require_query_stream = __commonJS({
  "node_modules/node-firebird/lib/wire/query-stream.js"(exports2, module2) {
    "use strict";
    var stream_1 = require("stream");
    function makeQueryStream(target, query, params, options) {
      options = options || {};
      const streamOptions = { objectMode: true };
      if (options.highWaterMark !== void 0) {
        streamOptions.highWaterMark = options.highWaterMark;
      }
      const queryOptions = { ...options };
      delete queryOptions.on;
      delete queryOptions.asStream;
      delete queryOptions.highWaterMark;
      const abortError = new Error("queryStream destroyed");
      let pendingNext = null;
      const resume = (err) => {
        if (pendingNext) {
          const next = pendingNext;
          pendingNext = null;
          next(err);
        }
      };
      const stream = new stream_1.Readable({
        ...streamOptions,
        read() {
          resume();
        },
        destroy(err, cb) {
          resume(abortError);
          cb(err);
        }
      });
      target.sequentially(query, params, function(row, _index, next) {
        if (stream.destroyed) {
          next(abortError);
          return;
        }
        if (stream.push(row)) {
          next();
        } else {
          pendingNext = next;
        }
      }, function(err) {
        if (err && err !== abortError) {
          stream.destroy(err);
        } else if (!stream.destroyed) {
          stream.push(null);
        }
      }, queryOptions);
      return stream;
    }
    module2.exports = makeQueryStream;
  }
});

// node_modules/node-firebird/lib/wire/batch-stream.js
var require_batch_stream = __commonJS({
  "node_modules/node-firebird/lib/wire/batch-stream.js"(exports2, module2) {
    "use strict";
    var stream_1 = require("stream");
    var callback_1 = require_callback();
    var utils_1 = require_utils();
    function makeBatchStream(target, query, options, ownsTransaction) {
      options = options || {};
      const flushRows = options.flushRows > 0 ? Math.floor(options.flushRows) : 1e3;
      const batchOptions = { ...options };
      delete batchOptions.flushRows;
      delete batchOptions.highWaterMark;
      let transaction = null;
      let statement = null;
      let buffered = [];
      const init = async () => {
        if (statement) {
          return;
        }
        transaction = ownsTransaction ? await target.transactionAsync() : target;
        statement = await (0, callback_1.fromCallback)((cb) => transaction.newStatement(query, cb));
      };
      const flush = async () => {
        if (!buffered.length) {
          return;
        }
        await init();
        const chunk = buffered;
        buffered = [];
        const result = await (0, callback_1.fromCallback)((cb) => statement.executeBatch(transaction, chunk, cb, batchOptions));
        if (!result.success) {
          throw (0, utils_1.batchResultToError)(result);
        }
        stream.recordCount += result.recordCount;
        for (const count of result.updateCounts) {
          stream.affectedRows += count;
        }
      };
      const cleanup = async (commit) => {
        if (statement) {
          const stmt = statement;
          statement = null;
          await new Promise((resolve) => stmt.release(() => resolve()));
        }
        if (ownsTransaction && transaction) {
          const tx = transaction;
          transaction = null;
          await (commit ? tx.commitAsync() : tx.rollbackAsync());
        }
      };
      const stream = new stream_1.Writable({
        objectMode: true,
        highWaterMark: options.highWaterMark > 0 ? options.highWaterMark : flushRows,
        write(row, _enc, cb) {
          if (!Array.isArray(row)) {
            cb(new Error("batchStream expects parameter-array rows"));
            return;
          }
          buffered.push(row);
          if (buffered.length >= flushRows) {
            flush().then(() => cb(), cb);
          } else {
            cb();
          }
        },
        final(cb) {
          flush().then(() => cleanup(true)).then(() => cb(), (err) => {
            cleanup(false).catch(() => {
            });
            cb(err);
          });
        },
        destroy(err, cb) {
          cleanup(false).then(() => cb(err), () => cb(err));
        }
      });
      stream.recordCount = 0;
      stream.affectedRows = 0;
      return stream;
    }
    module2.exports = makeBatchStream;
  }
});

// node_modules/node-firebird/lib/wire/database.js
var require_database = __commonJS({
  "node_modules/node-firebird/lib/wire/database.js"(exports2, module2) {
    "use strict";
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    var events_1 = __importDefault(require("events"));
    var callback_1 = require_callback();
    var utils_1 = require_utils();
    var const_1 = __importDefault(require_const());
    var sql_template_1 = require_sql_template();
    var xsqlvar_1 = require_xsqlvar();
    var eventConnection_1 = __importDefault(require_eventConnection());
    var fbEventManager_1 = __importDefault(require_fbEventManager());
    var query_stream_1 = __importDefault(require_query_stream());
    var batch_stream_1 = __importDefault(require_batch_stream());
    function readblob(blob, callback) {
      if (blob === void 0 || blob === null) {
        callback(null, blob);
        return;
      }
      if (typeof blob !== "function") {
        callback(null, blob);
        return;
      }
      blob(function(err, name, e) {
        if (err) {
          callback(err);
          return;
        }
        if (!e) {
          callback(null, null);
          return;
        }
        const chunks = [];
        let chunksLength = 0;
        e.on("data", function(chunk) {
          chunksLength += chunk.length;
          chunks.push(chunk);
        });
        e.on("end", function() {
          callback(null, Buffer.concat(chunks, chunksLength));
        });
        e.on("error", function(streamErr) {
          callback(streamErr);
        });
      });
    }
    function fetchBlobSyncRow(row, meta, nestTables, lowercaseKeys, transform, callback) {
      if (!row || !meta || !meta.length || !meta.some((m) => m && m.type === const_1.default.SQL_BLOB)) {
        callback(null, row);
        return;
      }
      const isArrayRow = Array.isArray(row);
      const keys = isArrayRow ? null : (0, xsqlvar_1.computeColumnKeys)(meta, nestTables, lowercaseKeys, transform);
      const blobCells = [];
      for (let i = 0; i < meta.length; i++) {
        if (!meta[i] || meta[i].type !== const_1.default.SQL_BLOB) {
          continue;
        }
        const target = keys ? (0, xsqlvar_1.nestCell)(row, keys[i].table) : row;
        const key = keys ? keys[i].key : i;
        if (typeof target[key] === "function" && !blobCells.some((cell) => cell.target === target && cell.key === key)) {
          blobCells.push({ target, key });
        }
      }
      if (!blobCells.length) {
        callback(null, row);
        return;
      }
      let pending = blobCells.length;
      let blobErr;
      blobCells.forEach(function(cell) {
        readblob(cell.target[cell.key], function(err, data) {
          if (err && !blobErr) {
            blobErr = err;
          }
          (0, xsqlvar_1.setCell)(cell.target, cell.key, data);
          pending--;
          if (pending === 0) {
            callback(blobErr, row);
          }
        });
      });
    }
    var Database = class extends events_1.default.EventEmitter {
      constructor(connection) {
        super();
        this.connection = connection;
        connection.db = this;
        this.eventid = 1;
        this._eventConnection = null;
        this._eventConnectionWaiters = null;
      }
      /**
       * Tagged-template query API: db.sql`SELECT ... ${value}` (see README).
       * Built lazily on first access; the compiled text is positional-only,
       * so the namedPlaceholders rewriter is disabled — any `:token` in the
       * template is PSQL (EXECUTE BLOCK), not a placeholder.
       */
      get sql() {
        return this._sql || (this._sql = (0, sql_template_1.makeSqlTag)((text, params, options) => this.queryAsync(text, params, { ...options, namedPlaceholders: false })));
      }
      escape(value) {
        return (0, utils_1.escape)(value, this.connection.accept.protocolVersion);
      }
      detach(callback, force) {
        var self = this;
        if (!force && !self.connection._isClosed && self.connection._pending.length > 0) {
          self.connection._detachAuto = true;
          self.connection._detachCallback = callback;
          return self;
        }
        if (self.connection._pooled === false) {
          self.connection.detach(function(err, obj) {
            self._closeEventConnection();
            self.connection.disconnect();
            self.emit("detach", false);
            if (callback)
              callback(err, obj);
          });
        } else {
          self.emit("detach", false);
          if (callback)
            callback();
        }
        return self;
      }
      transaction(options, callback) {
        return this.startTransaction(options, callback);
      }
      startTransaction(options, callback) {
        this.connection.startTransaction(options, callback);
        return this;
      }
      newStatement(query, callback) {
        const cb = callback;
        this.startTransaction(function(err, transaction) {
          if (err || !transaction) {
            cb(err);
            return;
          }
          transaction.newStatement(query, function(err2, statement) {
            if (err2) {
              cb(err2);
              return;
            }
            transaction.commit(function(err3) {
              cb(err3, statement);
            });
          });
        });
        return this;
      }
      execute(query, params, callback, options) {
        if (params instanceof Function) {
          options = callback;
          callback = params;
          params = void 0;
        }
        var self = this;
        self.connection.startTransaction(function(err, transaction) {
          if (err || !transaction) {
            (0, callback_1.doError)(err, callback);
            return;
          }
          transaction.execute(query, params, function(err2, result, meta, isSelect) {
            if (err2) {
              transaction.rollback(function() {
                (0, callback_1.doError)(err2, callback);
              });
              return;
            }
            transaction.commit(function(err3) {
              if (callback)
                callback(err3, result, meta, isSelect);
            });
          }, options);
        });
        return self;
      }
      /**
       * Bulk-execute `query` once per row via the Firebird 4 batch API
       * (protocol 16+) with all-or-nothing semantics: the batch runs in its
       * own transaction, committed only when every record succeeded and
       * rolled back otherwise. On failure the error of the first failed
       * record is reported, with the full completion attached as
       * err.batchCompletion. Use transaction.executeBatch for partial-success
       * handling.
       */
      executeBatch(query, rows, callback, options) {
        var self = this;
        self.connection.startTransaction(function(err, transaction) {
          if (err || !transaction) {
            (0, callback_1.doError)(err, callback);
            return;
          }
          transaction.executeBatch(query, rows, function(err2, result) {
            if (err2 || !result) {
              transaction.rollback(function() {
                (0, callback_1.doError)(err2, callback);
              });
              return;
            }
            if (!result.success) {
              transaction.rollback(function() {
                (0, callback_1.doError)((0, utils_1.batchResultToError)(result), callback);
              });
              return;
            }
            transaction.commit(function(err3) {
              if (callback)
                callback(err3, result);
            });
          }, options);
        });
        return self;
      }
      sequentially(query, params, on, callback, options = {}) {
        if (params instanceof Function) {
          options = callback;
          callback = on;
          on = params;
          params = void 0;
        }
        if (on === void 0) {
          throw new Error('Expected "on" delegate.');
        }
        if (callback instanceof Boolean) {
          options = callback;
          callback = void 0;
        }
        var self = this;
        var keyResolutionDone = false;
        var resolvedNest;
        var resolvedTransform;
        var _on = function(row, i, meta, next) {
          var done = false;
          var finish = function(err) {
            if (done) {
              return;
            }
            done = true;
            next(err);
          };
          if (!keyResolutionDone) {
            resolvedNest = (0, xsqlvar_1.resolveNestTables)(options, self.connection.options);
            resolvedTransform = (0, xsqlvar_1.resolveKeyTransform)(options, self.connection.options);
            keyResolutionDone = true;
          }
          fetchBlobSyncRow(row, meta, resolvedNest, self.connection._lowercase_keys, resolvedTransform, function(blobErr) {
            if (blobErr) {
              finish(blobErr);
              return;
            }
            try {
              var ret;
              if (on.length >= 3) {
                ret = on(row, i, finish);
              } else {
                ret = on(row, i);
              }
              if (ret && typeof ret.then === "function") {
                ret.then(function() {
                  finish();
                }).catch(finish);
              } else if (on.length < 3) {
                finish();
              }
            } catch (err) {
              finish(err);
            }
          });
        };
        if (typeof options === "boolean") {
          options = { asObject: !options, asStream: true, on: _on };
        } else {
          options = {
            asObject: true,
            asStream: true,
            on: _on,
            ...options
          };
        }
        self.execute(query, params, callback, options);
        return self;
      }
      /**
       * Run `query` and return an object-mode Readable emitting one row per
       * chunk (what pg-query-stream / mysql2 .stream() return), with real
       * backpressure: fetching pauses while the stream buffer is full. Runs
       * in its own transaction, like db.query. Destroying the stream early
       * (e.g. a pipeline() teardown) aborts the fetch and releases the
       * statement. Rows go through the regular decode path, so typeCast,
       * blobAsText and jsonAsObject all apply.
       */
      queryStream(query, params, options) {
        return (0, query_stream_1.default)(this, query, params, options);
      }
      /**
       * Bulk-insert Writable (the COPY FROM analogue, Firebird 4.0+): write
       * parameter-array rows, they are flushed in chunks through the batch
       * API on one prepared statement. Runs its own transaction — committed
       * on finish, rolled back on error/destroy (all-or-nothing for the
       * whole stream). BLOB columns accept Buffers/strings. After 'finish',
       * stream.recordCount / stream.affectedRows carry the totals.
       */
      batchStream(query, options) {
        return (0, batch_stream_1.default)(this, query, options, true);
      }
      query(query, params, callback, options = {}) {
        if (params instanceof Function) {
          options = callback || {};
          callback = params;
          params = void 0;
        }
        options = {
          asObject: true,
          asStream: callback === void 0 || callback === null,
          ...options
        };
        var self = this;
        self.execute(query, params, callback, options);
        return self;
      }
      drop(callback) {
        return this.connection.dropDatabase(callback);
      }
      /**
       * Cancel the operation currently executing on this connection by sending
       * an out-of-band op_cancel (Firebird 2.5+ / protocol 12+). The cancelled
       * operation fails through its own callback with err.gdscode ===
       * GDSCode.CANCELLED. `kind` defaults to fb_cancel_raise; cancellation is
       * per-attachment, not per-statement.
       */
      cancel(kind, callback) {
        if (typeof kind === "function") {
          callback = kind;
          kind = void 0;
        }
        this.connection.cancelOperation(kind, callback);
        return this;
      }
      /**
       * Send a lightweight wire round-trip probe (`op_ping` on Firebird 3.0+ /
       * protocol 13+, `op_info_database` on older servers) to verify that the
       * connection is still alive and responsive. Optional `timeout` (ms)
       * bounds how long to wait for the server response before failing the
       * connection with an `ETIMEDOUT` error.
       */
      ping(timeout, callback) {
        if (typeof timeout === "function") {
          callback = timeout;
          timeout = void 0;
        }
        this.connection.ping(timeout, callback);
        return this;
      }
      /**
       * Reset the session with `ALTER SESSION RESET` (Firebird 4+): clears
       * context variables, `ON COMMIT PRESERVE ROWS` temporary-table rows and
       * session settings (time zone, DECFLOAT, `SET BIND`, timeouts) back to
       * what the connection started with. The callback's second argument is
       * true when the reset ran, false when the server has no session reset
       * (Firebird 3 and older), in which case nothing is sent. Fails when the
       * attachment has an open transaction.
       */
      resetSession(callback) {
        var self = this;
        this.connection.supportsSessionReset(function(supported) {
          if (!supported) {
            if (callback)
              callback(void 0, false);
            return;
          }
          self.query("ALTER SESSION RESET", [], function(err) {
            if (callback) {
              if (err)
                callback(err);
              else
                callback(void 0, true);
            }
          });
        });
        return this;
      }
      /**
       * The attachment's auxiliary event connection, opened on first use and
       * shared by all event managers until detach (as fbclient does). Opening
       * and closing one per manager races with the server's teardown of the
       * old aux port, which can corrupt the main connection.
       */
      _getEventConnection(eventid, callback) {
        var self = this;
        if (self._eventConnection && self._eventConnection.isUsable()) {
          callback(null, self._eventConnection);
          return;
        }
        if (self._eventConnectionWaiters) {
          self._eventConnectionWaiters.push(callback);
          return;
        }
        self._eventConnection = null;
        const waiters = [callback];
        self._eventConnectionWaiters = waiters;
        const settle = function(err, conn) {
          if (self._eventConnectionWaiters === waiters)
            self._eventConnectionWaiters = null;
          if (!err)
            self._eventConnection = conn;
          for (const waiter of waiters) {
            if (err)
              (0, callback_1.doError)(err, waiter);
            else
              waiter(null, conn);
          }
        };
        if (process.env.FIREBIRD_DEBUG) {
          console.log("[fb-debug] Database.attachEvent: calling auxConnection, eventid=%d queue=%d", eventid, self.connection._queue.length);
        }
        this.connection.auxConnection(eventid, function(err, socket_info) {
          if (err) {
            if (process.env.FIREBIRD_DEBUG) {
              console.log("[fb-debug] Database.attachEvent: auxConnection error:", err.message);
            }
            settle(err);
            return;
          }
          if (process.env.FIREBIRD_DEBUG) {
            console.log("[fb-debug] Database.attachEvent: auxConnection ok, connecting to aux port %s:%d", socket_info.host, socket_info.port);
          }
          const host = socket_info.path ? "" : (0, utils_1.resolveEventHost)(self.connection.options, socket_info.host);
          const eventConnection = new eventConnection_1.default(host, socket_info.port, function(err2) {
            if (err2 && process.env.FIREBIRD_DEBUG) {
              console.log("[fb-debug] Database.attachEvent: EventConnection error:", err2.message);
            }
            settle(err2, eventConnection);
          }, self, socket_info.path);
        });
      }
      /** Close the shared event connection (after detach). */
      _closeEventConnection() {
        const conn = this._eventConnection;
        this._eventConnection = null;
        if (conn)
          conn.shutdown();
      }
      attachEvent(callback) {
        var self = this;
        const eventid = self.eventid++;
        let completed = false;
        const complete = function(err, manager) {
          if (completed)
            return;
          completed = true;
          callback(err, manager);
        };
        self._getEventConnection(eventid, function(err, eventConnection) {
          if (err) {
            (0, callback_1.doError)(err, complete);
            return;
          }
          if (process.env.FIREBIRD_DEBUG) {
            console.log("[fb-debug] Database.attachEvent: creating FbEventManager eventid=%d", eventid);
          }
          const evt = new fbEventManager_1.default(self, eventConnection.openChannel(), eventid, function(err2) {
            if (err2) {
              (0, callback_1.doError)(err2, complete);
              return;
            }
            if (process.env.FIREBIRD_DEBUG) {
              console.log("[fb-debug] Database.attachEvent: FbEventManager ready, eventid=%d", evt.eventid);
            }
            complete(err2, evt);
          });
        });
        return this;
      }
      /**
       * Create a physical tablespace.
       * Supported in Firebird 6.0+ (Protocol 20+).
       *
       * @param {string} name - The name of the tablespace.
       * @param {string} filePath - The physical file path for the tablespace.
       * @param {function} [callback] - Asynchronous completion callback.
       * @returns {Database}
       */
      createTablespace(name, filePath, callback) {
        const sql = `CREATE TABLESPACE ${name} FILE '${filePath}'`;
        return this.execute(sql, [], callback);
      }
      /**
       * Alter an existing tablespace physical location.
       * Supported in Firebird 6.0+ (Protocol 20+).
       *
       * @param {string} name - The name of the tablespace.
       * @param {string} filePath - The new physical file path.
       * @param {function} [callback] - Asynchronous completion callback.
       * @returns {Database}
       */
      alterTablespace(name, filePath, callback) {
        const sql = `ALTER TABLESPACE ${name} SET FILE TO '${filePath}'`;
        return this.execute(sql, [], callback);
      }
      /**
       * Drop a tablespace.
       * Supported in Firebird 6.0+ (Protocol 20+).
       *
       * @param {string} name - The name of the tablespace.
       * @param {function} [callback] - Asynchronous completion callback.
       * @returns {Database}
       */
      dropTablespace(name, callback) {
        const sql = `DROP TABLESPACE ${name}`;
        return this.execute(sql, [], callback);
      }
      /**
       * Create a schema/namespace. Can optionally partition/map the namespace
       * to a physical tablespace.
       * Supported in Firebird 6.0+ (Protocol 20+).
       *
       * @param {string} schemaName - The name of the schema.
       * @param {string} [tablespaceName] - Optional tablespace name to bind this schema namespace.
       * @param {function} [callback] - Asynchronous completion callback.
       * @returns {Database}
       */
      createSchema(schemaName, tablespaceName, callback) {
        if (typeof tablespaceName === "function") {
          callback = tablespaceName;
          tablespaceName = void 0;
        }
        let sql = `CREATE SCHEMA ${schemaName}`;
        if (tablespaceName) {
          sql += ` TABLESPACE ${tablespaceName}`;
        }
        return this.execute(sql, [], callback);
      }
      /**
       * Drop a schema.
       * Supported in Firebird 6.0+ (Protocol 20+).
       *
       * Without `cascade` the server refuses to drop a schema that still has
       * objects; with it, the schema's tables, views, procedures and other
       * objects are dropped too.
       *
       * @param {string} schemaName - The name of the schema.
       * @param {object} [options] - `{ cascade?: boolean, ifExists?: boolean }`.
       * @param {function} [callback] - Asynchronous completion callback.
       * @returns {Database}
       */
      dropSchema(schemaName, options, callback) {
        if (typeof options === "function") {
          callback = options;
          options = void 0;
        }
        const opts = options || {};
        let sql = "DROP SCHEMA ";
        if (opts.ifExists) {
          sql += "IF EXISTS ";
        }
        sql += schemaName;
        if (opts.cascade) {
          sql += " CASCADE";
        }
        return this.execute(sql, [], callback);
      }
      /*
       * Promise / async-await API.
       * Each *Async method wraps its callback counterpart; the callback API
       * stays untouched. The promises resolve with the rows alone unless
       * { withMeta: true } is passed, which resolves the full
       * { rows, fields, affectedRows, recordCounts, warnings } result.
       */
      queryAsync(query, params, options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.query(query, params, cb, options);
        });
      }
      executeAsync(query, params, options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.execute(query, params, cb, options);
        });
      }
      executeBatchAsync(query, rows, options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.executeBatch(query, rows, cb, options);
        });
      }
      /** `on` may hold the options when the params argument is the row callback
       *  (public overload: sequentiallyAsync(query, rowCallback, options)). */
      sequentiallyAsync(query, params, on, options) {
        if (params instanceof Function) {
          options = on;
          on = params;
          params = void 0;
        }
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.sequentially(query, params, on, cb, options);
        });
      }
      transactionAsync(options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.startTransaction(options, cb);
        });
      }
      startTransactionAsync(options) {
        return this.transactionAsync(options);
      }
      newStatementAsync(query) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.newStatement(query, cb);
        });
      }
      detachAsync(force) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.detach(cb, force);
        });
      }
      dropAsync() {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.drop(cb);
        });
      }
      attachEventAsync() {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.attachEvent(cb);
        });
      }
      cancelAsync(kind) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.cancel(kind, cb);
        });
      }
      pingAsync(timeout) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.ping(timeout, cb);
        });
      }
      resetSessionAsync() {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.resetSession(cb);
        });
      }
      /**
       * Run `work` inside a transaction: commits when the returned promise
       * resolves, rolls back when it rejects (the original error is rethrown,
       * even if the rollback itself fails).
       */
      async withTransaction(work, options) {
        const transaction = await this.transactionAsync(options);
        try {
          const result = await work(transaction);
          await (0, callback_1.fromCallback)(function(cb) {
            transaction.commit(cb);
          });
          return result;
        } catch (err) {
          try {
            await (0, callback_1.fromCallback)(function(cb) {
              transaction.rollback(cb);
            });
          } catch {
          }
          throw err;
        }
      }
    };
    module2.exports = Database;
  }
});

// node_modules/node-firebird/lib/named-params.js
var require_named_params = __commonJS({
  "node_modules/node-firebird/lib/named-params.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.parseNamedPlaceholders = parseNamedPlaceholders;
    exports2.isNamedParamsObject = isNamedParamsObject;
    exports2.bindNamedParams = bindNamedParams;
    var IDENT_START = /[A-Za-z_]/;
    var IDENT_PART = /[A-Za-z0-9_$]/;
    var CACHE_MAX = 100;
    var cache = /* @__PURE__ */ new Map();
    function parseNamedPlaceholders(sql) {
      var cached = cache.get(sql);
      if (cached)
        return cached;
      var out = "";
      var names = [];
      var i = 0;
      var n = sql.length;
      while (i < n) {
        var c = sql[i];
        if (c === "'" || c === '"') {
          var quote = c;
          var end = i + 1;
          while (end < n) {
            if (sql[end] === quote) {
              if (sql[end + 1] === quote) {
                end += 2;
                continue;
              }
              end++;
              break;
            }
            end++;
          }
          out += sql.slice(i, end);
          i = end;
        } else if (c === "-" && sql[i + 1] === "-") {
          var eol = sql.indexOf("\n", i);
          if (eol === -1)
            eol = n;
          out += sql.slice(i, eol);
          i = eol;
        } else if (c === "/" && sql[i + 1] === "*") {
          var close = sql.indexOf("*/", i + 2);
          close = close === -1 ? n : close + 2;
          out += sql.slice(i, close);
          i = close;
        } else if ((c === "q" || c === "Q") && sql[i + 1] === "'" && i + 2 < n && (i === 0 || !IDENT_PART.test(sql[i - 1]))) {
          var open = sql[i + 2];
          var closer = open === "(" ? ")" : open === "[" ? "]" : open === "{" ? "}" : open === "<" ? ">" : open;
          var stop = sql.indexOf(closer + "'", i + 3);
          stop = stop === -1 ? n : stop + 2;
          out += sql.slice(i, stop);
          i = stop;
        } else if (c === ":" && i + 1 < n && IDENT_START.test(sql[i + 1])) {
          var end2 = i + 2;
          while (end2 < n && IDENT_PART.test(sql[end2]))
            end2++;
          names.push(sql.slice(i + 1, end2));
          out += "?";
          i = end2;
        } else {
          out += c;
          i++;
        }
      }
      var result = names.length ? { sql: out, names } : { sql, names: null };
      if (cache.size >= CACHE_MAX) {
        cache.delete(cache.keys().next().value);
      }
      cache.set(sql, result);
      return result;
    }
    function isNamedParamsObject(params) {
      return params !== null && typeof params === "object" && !Array.isArray(params) && !Buffer.isBuffer(params) && !(params instanceof Date);
    }
    function bindNamedParams(names, params, serverNames) {
      var missing = [];
      var folded = null;
      var values = names.map(function(name) {
        if (Object.prototype.hasOwnProperty.call(params, name))
          return params[name];
        if (serverNames) {
          if (!folded) {
            folded = /* @__PURE__ */ Object.create(null);
            for (var key of Object.keys(params)) {
              var up = key.toUpperCase();
              folded[up] = up in folded ? null : key;
            }
          }
          var key2 = folded[name];
          if (key2 === null)
            throw new Error("Ambiguous value for named placeholder " + name + ": several keys differ only in case");
          if (key2 !== void 0)
            return params[key2];
        }
        missing.push(name);
        return void 0;
      });
      if (missing.length)
        throw new Error("Missing value for named placeholder(s): " + missing.join(", "));
      return values;
    }
  }
});

// node_modules/node-firebird/lib/wire/statement.js
var require_statement = __commonJS({
  "node_modules/node-firebird/lib/wire/statement.js"(exports2, module2) {
    "use strict";
    var callback_1 = require_callback();
    var named_params_1 = require_named_params();
    var Statement = class {
      constructor(connection) {
        this.connection = connection;
      }
      close(callback) {
        this.connection.closeStatement(this, callback);
      }
      drop(callback) {
        this.connection.dropStatement(this, callback);
      }
      release(callback) {
        this.connection.releaseStatement(this, callback);
      }
      execute(transaction, params, callback, options) {
        if (params instanceof Function) {
          options = callback;
          callback = params;
          params = void 0;
        }
        if (this.namedParams && (0, named_params_1.isNamedParamsObject)(params)) {
          try {
            params = (0, named_params_1.bindNamedParams)(this.namedParams, params, this.serverNamedParams);
          } catch (err) {
            (0, callback_1.doError)(err, callback);
            return;
          }
        }
        this.options = options;
        this.connection.executeStatement(transaction, this, params, callback, options);
      }
      fetch(transaction, count, callback) {
        this.connection.fetch(this, transaction, count, callback);
      }
      fetchScroll(transaction, direction, offset, count, callback) {
        if (typeof count === "function") {
          callback = count;
          count = void 0;
        }
        if (typeof offset === "function") {
          callback = offset;
          offset = void 0;
          count = void 0;
        }
        this.connection.fetchScroll(this, transaction, direction, offset, count, callback);
      }
      fetchAll(transaction, callback) {
        this.connection.fetchAll(this, transaction, callback);
      }
      /**
       * Execute this statement once per row via the Firebird 4 batch API
       * (protocol 16+). `rows` is an array of parameter arrays — or, when the
       * statement was prepared with named placeholders, of values-by-name
       * objects (the two forms can be mixed).
       */
      executeBatch(transaction, rows, callback, options) {
        var names = this.namedParams;
        var serverNames = this.serverNamedParams;
        if (names && Array.isArray(rows)) {
          try {
            rows = rows.map(function(row) {
              return (0, named_params_1.isNamedParamsObject)(row) ? (0, named_params_1.bindNamedParams)(names, row, serverNames) : row;
            });
          } catch (err) {
            (0, callback_1.doError)(err, callback);
            return;
          }
        }
        this.connection.executeBatch(transaction, this, rows, callback, options);
      }
      /* Promise / async-await API — wrappers over the callback methods above. */
      executeAsync(transaction, params, options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.execute(transaction, params, cb, options);
        });
      }
      executeBatchAsync(transaction, rows, options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.executeBatch(transaction, rows, cb, options);
        });
      }
      fetchAsync(transaction, count) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.fetch(transaction, count, cb);
        });
      }
      fetchScrollAsync(transaction, direction, offset, count) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.fetchScroll(transaction, direction, offset, count, cb);
        });
      }
      fetchAllAsync(transaction) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.fetchAll(transaction, cb);
        });
      }
      closeAsync() {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.close(cb);
        });
      }
      dropAsync() {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.drop(cb);
        });
      }
      releaseAsync() {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.release(cb);
        });
      }
    };
    module2.exports = Statement;
  }
});

// node_modules/node-firebird/lib/gdscodes.js
var require_gdscodes = __commonJS({
  "node_modules/node-firebird/lib/gdscodes.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.GDSCode = void 0;
    var GDSCode = {
      /** arithmetic exception, numeric overflow, or string truncation */
      ARITH_EXCEPT: 335544321,
      /** invalid database key */
      BAD_DBKEY: 335544322,
      /** file @1 is not a valid database */
      BAD_DB_FORMAT: 335544323,
      /** invalid database handle (no active connection) */
      BAD_DB_HANDLE: 335544324,
      /** bad parameters on attach or create database */
      BAD_DPB_CONTENT: 335544325,
      /** unrecognized database parameter block */
      BAD_DPB_FORM: 335544326,
      /** invalid request handle */
      BAD_REQ_HANDLE: 335544327,
      /** invalid BLOB handle */
      BAD_SEGSTR_HANDLE: 335544328,
      /** invalid BLOB ID */
      BAD_SEGSTR_ID: 335544329,
      /** invalid parameter in transaction parameter block */
      BAD_TPB_CONTENT: 335544330,
      /** invalid format for transaction parameter block */
      BAD_TPB_FORM: 335544331,
      /** invalid transaction handle (expecting explicit transaction start) */
      BAD_TRANS_HANDLE: 335544332,
      /** internal Firebird consistency check (@1) */
      BUG_CHECK: 335544333,
      /** conversion error from string "@1" */
      CONVERT_ERROR: 335544334,
      /** database file appears corrupt (@1) */
      DB_CORRUPT: 335544335,
      /** deadlock */
      DEADLOCK: 335544336,
      /** attempt to start more than @1 transactions */
      EXCESS_TRANS: 335544337,
      /** no match for first value expression */
      FROM_NO_MATCH: 335544338,
      /** information type inappropriate for object specified */
      INFINAP: 335544339,
      /** no information of this type available for object specified */
      INFONA: 335544340,
      /** unknown information item */
      INFUNK: 335544341,
      /** action cancelled by trigger (@1) to preserve data integrity */
      INTEG_FAIL: 335544342,
      /** invalid request BLR at offset @1 */
      INVALID_BLR: 335544343,
      /** I/O error during "@1" operation for file "@2" */
      IO_ERROR: 335544344,
      /** lock conflict on no wait transaction */
      LOCK_CONFLICT: 335544345,
      /** corrupt system table */
      METADATA_CORRUPT: 335544346,
      /** validation error for column @1, value "@2" */
      NOT_VALID: 335544347,
      /** no current record for fetch operation */
      NO_CUR_REC: 335544348,
      /** attempt to store duplicate value (visible to active transactions) in unique index @1 */
      NO_DUP: 335544349,
      /** program attempted to exit without finishing database */
      NO_FINISH: 335544350,
      /** unsuccessful metadata update */
      NO_META_UPDATE: 335544351,
      /** no permission for @1 access to @2 @3 */
      NO_PRIV: 335544352,
      /** transaction is not in limbo */
      NO_RECON: 335544353,
      /** invalid database key */
      NO_RECORD: 335544354,
      /** BLOB was not closed */
      NO_SEGSTR_CLOSE: 335544355,
      /** metadata is obsolete */
      OBSOLETE_METADATA: 335544356,
      /** cannot disconnect database with open transactions (@1 active) */
      OPEN_TRANS: 335544357,
      /** message length error (encountered @1, expected @2) */
      PORT_LEN: 335544358,
      /** attempted update of read-only column @1 */
      READ_ONLY_FIELD: 335544359,
      /** attempted update of read-only table */
      READ_ONLY_REL: 335544360,
      /** attempted update during read-only transaction */
      READ_ONLY_TRANS: 335544361,
      /** cannot update read-only view @1 */
      READ_ONLY_VIEW: 335544362,
      /** no transaction for request */
      REQ_NO_TRANS: 335544363,
      /** request synchronization error */
      REQ_SYNC: 335544364,
      /** request referenced an unavailable database */
      REQ_WRONG_DB: 335544365,
      /** segment buffer length shorter than expected */
      SEGMENT: 335544366,
      /** attempted retrieval of more segments than exist */
      SEGSTR_EOF: 335544367,
      /** attempted invalid operation on a BLOB */
      SEGSTR_NO_OP: 335544368,
      /** attempted read of a new, open BLOB */
      SEGSTR_NO_READ: 335544369,
      /** attempted action on BLOB outside transaction */
      SEGSTR_NO_TRANS: 335544370,
      /** attempted write to read-only BLOB */
      SEGSTR_NO_WRITE: 335544371,
      /** attempted reference to BLOB in unavailable database */
      SEGSTR_WRONG_DB: 335544372,
      /** operating system directive @1 failed */
      SYS_REQUEST: 335544373,
      /** attempt to fetch past the last record in a record stream */
      STREAM_EOF: 335544374,
      /** unavailable database */
      UNAVAILABLE: 335544375,
      /** table @1 was omitted from the transaction reserving list */
      UNRES_REL: 335544376,
      /** request includes a DSRI extension not supported in this implementation */
      UNS_EXT: 335544377,
      /** feature is not supported */
      WISH_LIST: 335544378,
      /** unsupported on-disk structure for file @1; found @2.@3, support @4.@5 */
      WRONG_ODS: 335544379,
      /** wrong number of arguments on call */
      WRONUMARG: 335544380,
      /** Implementation limit exceeded */
      IMP_EXC: 335544381,
      /** @1 */
      RANDOM: 335544382,
      /** unrecoverable conflict with limbo transaction @1 */
      FATAL_CONFLICT: 335544383,
      /** internal error */
      BADBLK: 335544384,
      /** internal error */
      INVPOOLCL: 335544385,
      /** too many requests */
      NOPOOLIDS: 335544386,
      /** internal error */
      RELBADBLK: 335544387,
      /** block size exceeds implementation restriction */
      BLKTOOBIG: 335544388,
      /** buffer exhausted */
      BUFEXH: 335544389,
      /** BLR syntax error: expected @1 at offset @2, encountered @3 */
      SYNTAXERR: 335544390,
      /** buffer in use */
      BUFINUSE: 335544391,
      /** internal error */
      BDBINCON: 335544392,
      /** request in use */
      REQINUSE: 335544393,
      /** incompatible version of on-disk structure */
      BADODSVER: 335544394,
      /** table @1 is not defined */
      RELNOTDEF: 335544395,
      /** column @1 is not defined in table @2 */
      FLDNOTDEF: 335544396,
      /** internal error */
      DIRTYPAGE: 335544397,
      /** internal error */
      WAIFORTRA: 335544398,
      /** internal error */
      DOUBLELOC: 335544399,
      /** internal error */
      NODNOTFND: 335544400,
      /** internal error */
      DUPNODFND: 335544401,
      /** internal error */
      LOCNOTMAR: 335544402,
      /** page @1 is of wrong type (expected @2, found @3) */
      BADPAGTYP: 335544403,
      /** database corrupted */
      CORRUPT: 335544404,
      /** checksum error on database page @1 */
      BADPAGE: 335544405,
      /** index is broken */
      BADINDEX: 335544406,
      /** database handle not zero */
      DBBNOTZER: 335544407,
      /** transaction handle not zero */
      TRANOTZER: 335544408,
      /** transaction--request mismatch (synchronization error) */
      TRAREQMIS: 335544409,
      /** bad handle count */
      BADHNDCNT: 335544410,
      /** wrong version of transaction parameter block */
      WROTPBVER: 335544411,
      /** unsupported BLR version (expected @1, encountered @2) */
      WROBLRVER: 335544412,
      /** wrong version of database parameter block */
      WRODPBVER: 335544413,
      /** BLOB and array data types are not supported for @1 operation */
      BLOBNOTSUP: 335544414,
      /** database corrupted */
      BADRELATION: 335544415,
      /** internal error */
      NODETACH: 335544416,
      /** internal error */
      NOTREMOTE: 335544417,
      /** transaction in limbo */
      TRAINLIM: 335544418,
      /** transaction not in limbo */
      NOTINLIM: 335544419,
      /** transaction outstanding */
      TRAOUTSTA: 335544420,
      /** connection rejected by remote interface */
      CONNECT_REJECT: 335544421,
      /** internal error */
      DBFILE: 335544422,
      /** internal error */
      ORPHAN: 335544423,
      /** no lock manager available */
      NO_LOCK_MGR: 335544424,
      /** context already in use (BLR error) */
      CTXINUSE: 335544425,
      /** context not defined (BLR error) */
      CTXNOTDEF: 335544426,
      /** data operation not supported */
      DATNOTSUP: 335544427,
      /** undefined message number */
      BADMSGNUM: 335544428,
      /** undefined parameter number */
      BADPARNUM: 335544429,
      /** unable to allocate memory from operating system */
      VIRMEMEXH: 335544430,
      /** blocking signal has been received */
      BLOCKING_SIGNAL: 335544431,
      /** lock manager error */
      LOCKMANERR: 335544432,
      /** communication error with journal "@1" */
      JOURNERR: 335544433,
      /** key size exceeds implementation restriction for index @1 */
      KEYTOOBIG: 335544434,
      /** null segment of UNIQUE KEY */
      NULLSEGKEY: 335544435,
      /** SQL error code = @1 */
      SQLERR: 335544436,
      /** wrong DYN version */
      WRODYNVER: 335544437,
      /** function @1 is not defined */
      FUNNOTDEF: 335544438,
      /** function @1 could not be matched */
      FUNMISMAT: 335544439,
      BAD_MSG_VEC: 335544440,
      /** database detach completed with errors */
      BAD_DETACH: 335544441,
      /** database system cannot read argument @1 */
      NOARGACC_READ: 335544442,
      /** database system cannot write argument @1 */
      NOARGACC_WRITE: 335544443,
      /** operation not supported */
      READ_ONLY: 335544444,
      /** @1 extension error */
      EXT_ERR: 335544445,
      /** not updatable */
      NON_UPDATABLE: 335544446,
      /** no rollback performed */
      NO_ROLLBACK: 335544447,
      BAD_SEC_INFO: 335544448,
      INVALID_SEC_INFO: 335544449,
      /** @1 */
      MISC_INTERPRETED: 335544450,
      /** update conflicts with concurrent update */
      UPDATE_CONFLICT: 335544451,
      /** product @1 is not licensed */
      UNLICENSED: 335544452,
      /** object @1 is in use */
      OBJ_IN_USE: 335544453,
      /** filter not found to convert type @1 to type @2 */
      NOFILTER: 335544454,
      /** cannot attach active shadow file */
      SHADOW_ACCESSED: 335544455,
      /** invalid slice description language at offset @1 */
      INVALID_SDL: 335544456,
      /** subscript out of bounds */
      OUT_OF_BOUNDS: 335544457,
      /** column not array or invalid dimensions (expected @1, encountered @2) */
      INVALID_DIMENSION: 335544458,
      /** record from transaction @1 is stuck in limbo */
      REC_IN_LIMBO: 335544459,
      /** a file in manual shadow @1 is unavailable */
      SHADOW_MISSING: 335544460,
      /** secondary server attachments cannot validate databases */
      CANT_VALIDATE: 335544461,
      /** secondary server attachments cannot start journaling */
      CANT_START_JOURNAL: 335544462,
      /** generator @1 is not defined */
      GENNOTDEF: 335544463,
      /** secondary server attachments cannot start logging */
      CANT_START_LOGGING: 335544464,
      /** invalid BLOB type for operation */
      BAD_SEGSTR_TYPE: 335544465,
      /** violation of FOREIGN KEY constraint @1 on table @2 */
      FOREIGN_KEY: 335544466,
      /** minor version too high found @1 expected @2 */
      HIGH_MINOR: 335544467,
      /** transaction @1 is @2 */
      TRA_STATE: 335544468,
      /** transaction marked invalid and cannot be committed */
      TRANS_INVALID: 335544469,
      /** cache buffer for page @1 invalid */
      BUF_INVALID: 335544470,
      /** there is no index in table @1 with id @2 */
      INDEXNOTDEFINED: 335544471,
      /** Your user name and password are not defined. Ask your database administrator to set up a Firebird login. */
      LOGIN: 335544472,
      /** invalid bookmark handle */
      INVALID_BOOKMARK: 335544473,
      /** invalid lock level @1 */
      BAD_LOCK_LEVEL: 335544474,
      /** lock on table @1 conflicts with existing lock */
      RELATION_LOCK: 335544475,
      /** requested record lock conflicts with existing lock */
      RECORD_LOCK: 335544476,
      /** maximum indexes per table (@1) exceeded */
      MAX_IDX: 335544477,
      /** enable journal for database before starting online dump */
      JRN_ENABLE: 335544478,
      /** online dump failure. Retry dump */
      OLD_FAILURE: 335544479,
      /** an online dump is already in progress */
      OLD_IN_PROGRESS: 335544480,
      /** no more disk/tape space. Cannot continue online dump */
      OLD_NO_SPACE: 335544481,
      /** journaling allowed only if database has Write-ahead Log */
      NO_WAL_NO_JRN: 335544482,
      /** maximum number of online dump files that can be specified is 16 */
      NUM_OLD_FILES: 335544483,
      /** error in opening Write-ahead Log file during recovery */
      WAL_FILE_OPEN: 335544484,
      /** invalid statement handle */
      BAD_STMT_HANDLE: 335544485,
      /** Write-ahead log subsystem failure */
      WAL_FAILURE: 335544486,
      /** WAL Writer error */
      WALW_ERR: 335544487,
      /** Log file header of @1 too small */
      LOGH_SMALL: 335544488,
      /** Invalid version of log file @1 */
      LOGH_INV_VERSION: 335544489,
      /** Log file @1 not latest in the chain but open flag still set */
      LOGH_OPEN_FLAG: 335544490,
      /** Log file @1 not closed properly; database recovery may be required */
      LOGH_OPEN_FLAG2: 335544491,
      /** Database name in the log file @1 is different */
      LOGH_DIFF_DBNAME: 335544492,
      /** Unexpected end of log file @1 at offset @2 */
      LOGF_UNEXPECTED_EOF: 335544493,
      /** Incomplete log record at offset @1 in log file @2 */
      LOGR_INCOMPLETE: 335544494,
      /** Log record header too small at offset @1 in log file @2 */
      LOGR_HEADER_SMALL: 335544495,
      /** Log block too small at offset @1 in log file @2 */
      LOGB_SMALL: 335544496,
      /** Illegal attempt to attach to an uninitialized WAL segment for @1 */
      WAL_ILLEGAL_ATTACH: 335544497,
      /** Invalid WAL parameter block option @1 */
      WAL_INVALID_WPB: 335544498,
      /** Cannot roll over to the next log file @1 */
      WAL_ERR_ROLLOVER: 335544499,
      /** database does not use Write-ahead Log */
      NO_WAL: 335544500,
      /** cannot drop log file when journaling is enabled */
      DROP_WAL: 335544501,
      /** reference to invalid stream number */
      STREAM_NOT_DEFINED: 335544502,
      /** WAL subsystem encountered error */
      WAL_SUBSYS_ERROR: 335544503,
      /** WAL subsystem corrupted */
      WAL_SUBSYS_CORRUPT: 335544504,
      /** must specify archive file when enabling long term journal for databases with round-robin log files */
      NO_ARCHIVE: 335544505,
      /** database @1 shutdown in progress */
      SHUTINPROG: 335544506,
      /** refresh range number @1 already in use */
      RANGE_IN_USE: 335544507,
      /** refresh range number @1 not found */
      RANGE_NOT_FOUND: 335544508,
      /** CHARACTER SET @1 is not defined */
      CHARSET_NOT_FOUND: 335544509,
      /** lock time-out on wait transaction */
      LOCK_TIMEOUT: 335544510,
      /** procedure @1 is not defined */
      PRCNOTDEF: 335544511,
      /** Parameter mismatch for procedure @1 */
      PRCMISMAT: 335544512,
      /** Database @1: WAL subsystem bug for pid @2 @3 */
      WAL_BUGCHECK: 335544513,
      /** Could not expand the WAL segment for database @1 */
      WAL_CANT_EXPAND: 335544514,
      /** status code @1 unknown */
      CODNOTDEF: 335544515,
      /** exception @1 not defined */
      XCPNOTDEF: 335544516,
      /** exception @1 */
      EXCEPT: 335544517,
      /** restart shared cache manager */
      CACHE_RESTART: 335544518,
      /** invalid lock handle */
      BAD_LOCK_HANDLE: 335544519,
      /** long-term journaling already enabled */
      JRN_PRESENT: 335544520,
      /** Unable to roll over please see Firebird log. */
      WAL_ERR_ROLLOVER2: 335544521,
      /** WAL I/O error. Please see Firebird log. */
      WAL_ERR_LOGWRITE: 335544522,
      /** WAL writer - Journal server communication error. Please see Firebird log. */
      WAL_ERR_JRN_COMM: 335544523,
      /** WAL buffers cannot be increased. Please see Firebird log. */
      WAL_ERR_EXPANSION: 335544524,
      /** WAL setup error. Please see Firebird log. */
      WAL_ERR_SETUP: 335544525,
      /** obsolete */
      WAL_ERR_WW_SYNC: 335544526,
      /** Cannot start WAL writer for the database @1 */
      WAL_ERR_WW_START: 335544527,
      /** database @1 shutdown */
      SHUTDOWN: 335544528,
      /** cannot modify an existing user privilege */
      EXISTING_PRIV_MOD: 335544529,
      /** Cannot delete PRIMARY KEY being used in FOREIGN KEY definition. */
      PRIMARY_KEY_REF: 335544530,
      /** Column used in a PRIMARY constraint must be NOT NULL. */
      PRIMARY_KEY_NOTNULL: 335544531,
      /** Name of Referential Constraint not defined in constraints table. */
      REF_CNSTRNT_NOTFOUND: 335544532,
      /** Non-existent PRIMARY or UNIQUE KEY specified for FOREIGN KEY. */
      FOREIGN_KEY_NOTFOUND: 335544533,
      /** Cannot update constraints (RDB$REF_CONSTRAINTS). */
      REF_CNSTRNT_UPDATE: 335544534,
      /** Cannot update constraints (RDB$CHECK_CONSTRAINTS). */
      CHECK_CNSTRNT_UPDATE: 335544535,
      /** Cannot delete CHECK constraint entry (RDB$CHECK_CONSTRAINTS) */
      CHECK_CNSTRNT_DEL: 335544536,
      /** Cannot delete index segment used by an Integrity Constraint */
      INTEG_INDEX_SEG_DEL: 335544537,
      /** Cannot update index segment used by an Integrity Constraint */
      INTEG_INDEX_SEG_MOD: 335544538,
      /** Cannot delete index used by an Integrity Constraint */
      INTEG_INDEX_DEL: 335544539,
      /** Cannot modify index used by an Integrity Constraint */
      INTEG_INDEX_MOD: 335544540,
      /** Cannot delete trigger used by a CHECK Constraint */
      CHECK_TRIG_DEL: 335544541,
      /** Cannot update trigger used by a CHECK Constraint */
      CHECK_TRIG_UPDATE: 335544542,
      /** Cannot delete column being used in an Integrity Constraint. */
      CNSTRNT_FLD_DEL: 335544543,
      /** Cannot rename column being used in an Integrity Constraint. */
      CNSTRNT_FLD_RENAME: 335544544,
      /** Cannot update constraints (RDB$RELATION_CONSTRAINTS). */
      REL_CNSTRNT_UPDATE: 335544545,
      /** Cannot define constraints on views */
      CONSTAINT_ON_VIEW: 335544546,
      /** internal Firebird consistency check (invalid RDB$CONSTRAINT_TYPE) */
      INVLD_CNSTRNT_TYPE: 335544547,
      /** Attempt to define a second PRIMARY KEY for the same table */
      PRIMARY_KEY_EXISTS: 335544548,
      /** cannot modify or erase a system trigger */
      SYSTRIG_UPDATE: 335544549,
      /** only the owner of a table may reassign ownership */
      NOT_REL_OWNER: 335544550,
      /** could not find object for GRANT */
      GRANT_OBJ_NOTFOUND: 335544551,
      /** could not find column for GRANT */
      GRANT_FLD_NOTFOUND: 335544552,
      /** user does not have GRANT privileges for operation */
      GRANT_NOPRIV: 335544553,
      /** object has non-SQL security class defined */
      NONSQL_SECURITY_REL: 335544554,
      /** column has non-SQL security class defined */
      NONSQL_SECURITY_FLD: 335544555,
      /** Write-ahead Log without shared cache configuration not allowed */
      WAL_CACHE_ERR: 335544556,
      /** database shutdown unsuccessful */
      SHUTFAIL: 335544557,
      /** Operation violates CHECK constraint @1 on view or table @2 */
      CHECK_CONSTRAINT: 335544558,
      /** invalid service handle */
      BAD_SVC_HANDLE: 335544559,
      /** database @1 shutdown in @2 seconds */
      SHUTWARN: 335544560,
      /** wrong version of service parameter block */
      WROSPBVER: 335544561,
      /** unrecognized service parameter block */
      BAD_SPB_FORM: 335544562,
      /** service @1 is not defined */
      SVCNOTDEF: 335544563,
      /** long-term journaling not enabled */
      NO_JRN: 335544564,
      /** Cannot transliterate character between character sets */
      TRANSLITERATION_FAILED: 335544565,
      /** WAL defined; Cache Manager must be started first */
      START_CM_FOR_WAL: 335544566,
      /** Overflow log specification required for round-robin log */
      WAL_OVFLOW_LOG_REQUIRED: 335544567,
      /** Implementation of text subtype @1 not located. */
      TEXT_SUBTYPE: 335544568,
      /** Dynamic SQL Error */
      DSQL_ERROR: 335544569,
      /** Invalid command */
      DSQL_COMMAND_ERR: 335544570,
      /** Data type for constant unknown */
      DSQL_CONSTANT_ERR: 335544571,
      /** Invalid cursor reference */
      DSQL_CURSOR_ERR: 335544572,
      /** Data type unknown */
      DSQL_DATATYPE_ERR: 335544573,
      /** Invalid cursor declaration */
      DSQL_DECL_ERR: 335544574,
      /** Cursor @1 is not updatable */
      DSQL_CURSOR_UPDATE_ERR: 335544575,
      /** Attempt to reopen an open cursor */
      DSQL_CURSOR_OPEN_ERR: 335544576,
      /** Attempt to reclose a closed cursor */
      DSQL_CURSOR_CLOSE_ERR: 335544577,
      /** Column unknown */
      DSQL_FIELD_ERR: 335544578,
      /** Internal error */
      DSQL_INTERNAL_ERR: 335544579,
      /** Table unknown */
      DSQL_RELATION_ERR: 335544580,
      /** Procedure unknown */
      DSQL_PROCEDURE_ERR: 335544581,
      /** Request unknown */
      DSQL_REQUEST_ERR: 335544582,
      /** SQLDA error */
      DSQL_SQLDA_ERR: 335544583,
      /** Count of read-write columns does not equal count of values */
      DSQL_VAR_COUNT_ERR: 335544584,
      /** Invalid statement handle */
      DSQL_STMT_HANDLE: 335544585,
      /** Function unknown */
      DSQL_FUNCTION_ERR: 335544586,
      /** Column is not a BLOB */
      DSQL_BLOB_ERR: 335544587,
      /** COLLATION @1 for CHARACTER SET @2 is not defined */
      COLLATION_NOT_FOUND: 335544588,
      /** COLLATION @1 is not valid for specified CHARACTER SET */
      COLLATION_NOT_FOR_CHARSET: 335544589,
      /** Option specified more than once */
      DSQL_DUP_OPTION: 335544590,
      /** Unknown transaction option */
      DSQL_TRAN_ERR: 335544591,
      /** Invalid array reference */
      DSQL_INVALID_ARRAY: 335544592,
      /** Array declared with too many dimensions */
      DSQL_MAX_ARR_DIM_EXCEEDED: 335544593,
      /** Illegal array dimension range */
      DSQL_ARR_RANGE_ERROR: 335544594,
      /** Trigger unknown */
      DSQL_TRIGGER_ERR: 335544595,
      /** Subselect illegal in this context */
      DSQL_SUBSELECT_ERR: 335544596,
      /** Cannot prepare a CREATE DATABASE statement */
      DSQL_CRDB_PREPARE_ERR: 335544597,
      /** must specify column name for view select expression */
      SPECIFY_FIELD_ERR: 335544598,
      /** number of columns does not match select list */
      NUM_FIELD_ERR: 335544599,
      /** Only simple column names permitted for VIEW WITH CHECK OPTION */
      COL_NAME_ERR: 335544600,
      /** No WHERE clause for VIEW WITH CHECK OPTION */
      WHERE_ERR: 335544601,
      /** Only one table allowed for VIEW WITH CHECK OPTION */
      TABLE_VIEW_ERR: 335544602,
      /** DISTINCT, GROUP or HAVING not permitted for VIEW WITH CHECK OPTION */
      DISTINCT_ERR: 335544603,
      /** FOREIGN KEY column count does not match PRIMARY KEY */
      KEY_FIELD_COUNT_ERR: 335544604,
      /** No subqueries permitted for VIEW WITH CHECK OPTION */
      SUBQUERY_ERR: 335544605,
      /** expression evaluation not supported */
      EXPRESSION_EVAL_ERR: 335544606,
      /** gen.c: node not supported */
      NODE_ERR: 335544607,
      /** Unexpected end of command */
      COMMAND_END_ERR: 335544608,
      /** INDEX @1 */
      INDEX_NAME: 335544609,
      /** EXCEPTION @1 */
      EXCEPTION_NAME: 335544610,
      /** COLUMN @1 */
      FIELD_NAME: 335544611,
      /** Token unknown */
      TOKEN_ERR: 335544612,
      /** union not supported */
      UNION_ERR: 335544613,
      /** Unsupported DSQL construct */
      DSQL_CONSTRUCT_ERR: 335544614,
      /** column used with aggregate */
      FIELD_AGGREGATE_ERR: 335544615,
      /** invalid column reference */
      FIELD_REF_ERR: 335544616,
      /** invalid ORDER BY clause */
      ORDER_BY_ERR: 335544617,
      /** Return mode by value not allowed for this data type */
      RETURN_MODE_ERR: 335544618,
      /** External functions cannot have more than 10 parameters */
      EXTERN_FUNC_ERR: 335544619,
      /** alias @1 conflicts with an alias in the same statement */
      ALIAS_CONFLICT_ERR: 335544620,
      /** alias @1 conflicts with a procedure in the same statement */
      PROCEDURE_CONFLICT_ERROR: 335544621,
      /** alias @1 conflicts with a table in the same statement */
      RELATION_CONFLICT_ERR: 335544622,
      /** Illegal use of keyword VALUE */
      DSQL_DOMAIN_ERR: 335544623,
      /** segment count of 0 defined for index @1 */
      IDX_SEG_ERR: 335544624,
      /** A node name is not permitted in a secondary, shadow, cache or log file name */
      NODE_NAME_ERR: 335544625,
      /** TABLE @1 */
      TABLE_NAME: 335544626,
      /** PROCEDURE @1 */
      PROC_NAME: 335544627,
      /** cannot create index @1 */
      IDX_CREATE_ERR: 335544628,
      /** Write-ahead Log with shadowing configuration not allowed */
      WAL_SHADOW_ERR: 335544629,
      /** there are @1 dependencies */
      DEPENDENCY: 335544630,
      /** too many keys defined for index @1 */
      IDX_KEY_ERR: 335544631,
      /** Preceding file did not specify length, so @1 must include starting page number */
      DSQL_FILE_LENGTH_ERR: 335544632,
      /** Shadow number must be a positive integer */
      DSQL_SHADOW_NUMBER_ERR: 335544633,
      /** Token unknown - line @1, column @2 */
      DSQL_TOKEN_UNK_ERR: 335544634,
      /** there is no alias or table named @1 at this scope level */
      DSQL_NO_RELATION_ALIAS: 335544635,
      /** there is no index @1 for table @2 */
      INDEXNAME: 335544636,
      /** table or procedure @1 is not referenced in plan */
      NO_STREAM_PLAN: 335544637,
      /** table or procedure @1 is referenced more than once in plan; use aliases to distinguish */
      STREAM_TWICE: 335544638,
      /** table or procedure @1 is referenced in the plan but not the from list */
      STREAM_NOT_FOUND: 335544639,
      /** Invalid use of CHARACTER SET or COLLATE */
      COLLATION_REQUIRES_TEXT: 335544640,
      /** Specified domain or source column @1 does not exist */
      DSQL_DOMAIN_NOT_FOUND: 335544641,
      /** index @1 cannot be used in the specified plan */
      INDEX_UNUSED: 335544642,
      /** the table @1 is referenced twice; use aliases to differentiate */
      DSQL_SELF_JOIN: 335544643,
      /** attempt to fetch before the first record in a record stream */
      STREAM_BOF: 335544644,
      /** the current position is on a crack */
      STREAM_CRACK: 335544645,
      /** database or file exists */
      DB_OR_FILE_EXISTS: 335544646,
      /** invalid comparison operator for find operation */
      INVALID_OPERATOR: 335544647,
      /** Connection lost to pipe server */
      CONN_LOST: 335544648,
      /** bad checksum */
      BAD_CHECKSUM: 335544649,
      /** wrong page type */
      PAGE_TYPE_ERR: 335544650,
      /** Cannot insert because the file is readonly or is on a read only medium. */
      EXT_READONLY_ERR: 335544651,
      /** multiple rows in singleton select */
      SING_SELECT_ERR: 335544652,
      /** cannot attach to password database */
      PSW_ATTACH: 335544653,
      /** cannot start transaction for password database */
      PSW_START_TRANS: 335544654,
      /** invalid direction for find operation */
      INVALID_DIRECTION: 335544655,
      /** variable @1 conflicts with parameter in same procedure */
      DSQL_VAR_CONFLICT: 335544656,
      /** Array/BLOB/DATE data types not allowed in arithmetic */
      DSQL_NO_BLOB_ARRAY: 335544657,
      /** @1 is not a valid base table of the specified view */
      DSQL_BASE_TABLE: 335544658,
      /** table or procedure @1 is referenced twice in view; use an alias to distinguish */
      DUPLICATE_BASE_TABLE: 335544659,
      /** view @1 has more than one base table; use aliases to distinguish */
      VIEW_ALIAS: 335544660,
      /** cannot add index, index root page is full. */
      INDEX_ROOT_PAGE_FULL: 335544661,
      /** BLOB SUB_TYPE @1 is not defined */
      DSQL_BLOB_TYPE_UNKNOWN: 335544662,
      /** Too many concurrent executions of the same request */
      REQ_MAX_CLONES_EXCEEDED: 335544663,
      /** duplicate specification of @1 - not supported */
      DSQL_DUPLICATE_SPEC: 335544664,
      /** violation of PRIMARY or UNIQUE KEY constraint @1 on table @2 */
      UNIQUE_KEY_VIOLATION: 335544665,
      /** server version too old to support all CREATE DATABASE options */
      SRVR_VERSION_TOO_OLD: 335544666,
      /** drop database completed with errors */
      DRDB_COMPLETED_WITH_ERRS: 335544667,
      /** procedure @1 does not return any values */
      DSQL_PROCEDURE_USE_ERR: 335544668,
      /** count of column list and variable list do not match */
      DSQL_COUNT_MISMATCH: 335544669,
      /** attempt to index BLOB column in index @1 */
      BLOB_IDX_ERR: 335544670,
      /** attempt to index array column in index @1 */
      ARRAY_IDX_ERR: 335544671,
      /** too few key columns found for index @1 (incorrect column name?) */
      KEY_FIELD_ERR: 335544672,
      /** cannot delete */
      NO_DELETE: 335544673,
      /** last column in a table cannot be deleted */
      DEL_LAST_FIELD: 335544674,
      /** sort error */
      SORT_ERR: 335544675,
      /** sort error: not enough memory */
      SORT_MEM_ERR: 335544676,
      /** too many versions */
      VERSION_ERR: 335544677,
      /** invalid key position */
      INVAL_KEY_POSN: 335544678,
      /** segments not allowed in expression index @1 */
      NO_SEGMENTS_ERR: 335544679,
      /** sort error: corruption in data structure */
      CRRP_DATA_ERR: 335544680,
      /** new record size of @1 bytes is too big */
      REC_SIZE_ERR: 335544681,
      /** Inappropriate self-reference of column */
      DSQL_FIELD_REF: 335544682,
      /** request depth exceeded. (Recursive definition?) */
      REQ_DEPTH_EXCEEDED: 335544683,
      /** cannot access column @1 in view @2 */
      NO_FIELD_ACCESS: 335544684,
      /** dbkey not available for multi-table views */
      NO_DBKEY: 335544685,
      /** journal file wrong format */
      JRN_FORMAT_ERR: 335544686,
      /** intermediate journal file full */
      JRN_FILE_FULL: 335544687,
      /** The prepare statement identifies a prepare statement with an open cursor */
      DSQL_OPEN_CURSOR_REQUEST: 335544688,
      /** Firebird error */
      IB_ERROR: 335544689,
      /** Cache redefined */
      CACHE_REDEF: 335544690,
      /** Insufficient memory to allocate page buffer cache */
      CACHE_TOO_SMALL: 335544691,
      /** Log redefined */
      LOG_REDEF: 335544692,
      /** Log size too small */
      LOG_TOO_SMALL: 335544693,
      /** Log partition size too small */
      PARTITION_TOO_SMALL: 335544694,
      /** Partitions not supported in series of log file specification */
      PARTITION_NOT_SUPP: 335544695,
      /** Total length of a partitioned log must be specified */
      LOG_LENGTH_SPEC: 335544696,
      /** Precision must be from 1 to 18 */
      PRECISION_ERR: 335544697,
      /** Scale must be between zero and precision */
      SCALE_NOGT: 335544698,
      /** Short integer expected */
      EXPEC_SHORT: 335544699,
      /** Long integer expected */
      EXPEC_LONG: 335544700,
      /** Unsigned short integer expected */
      EXPEC_USHORT: 335544701,
      /** Invalid ESCAPE sequence */
      ESCAPE_INVALID: 335544702,
      /** service @1 does not have an associated executable */
      SVCNOEXE: 335544703,
      /** Failed to locate host machine. */
      NET_LOOKUP_ERR: 335544704,
      /** Undefined service @1/@2. */
      SERVICE_UNKNOWN: 335544705,
      /** The specified name was not found in the hosts file or Domain Name Services. */
      HOST_UNKNOWN: 335544706,
      /** user does not have GRANT privileges on base table/view for operation */
      GRANT_NOPRIV_ON_BASE: 335544707,
      /** Ambiguous column reference. */
      DYN_FLD_AMBIGUOUS: 335544708,
      /** Invalid aggregate reference */
      DSQL_AGG_REF_ERR: 335544709,
      /** navigational stream @1 references a view with more than one base table */
      COMPLEX_VIEW: 335544710,
      /** Attempt to execute an unprepared dynamic SQL statement. */
      UNPREPARED_STMT: 335544711,
      /** Positive value expected */
      EXPEC_POSITIVE: 335544712,
      /** Incorrect values within SQLDA structure */
      DSQL_SQLDA_VALUE_ERR: 335544713,
      /** invalid blob id */
      INVALID_ARRAY_ID: 335544714,
      /** Operation not supported for EXTERNAL FILE table @1 */
      EXTFILE_UNS_OP: 335544715,
      /** Service is currently busy: @1 */
      SVC_IN_USE: 335544716,
      /** stack size insufficient to execute current request */
      ERR_STACK_LIMIT: 335544717,
      /** Invalid key for find operation */
      INVALID_KEY: 335544718,
      /** Error initializing the network software. */
      NET_INIT_ERROR: 335544719,
      /** Unable to load required library @1. */
      LOADLIB_FAILURE: 335544720,
      /** Unable to complete network request to host "@1". */
      NETWORK_ERROR: 335544721,
      /** Failed to establish a connection. */
      NET_CONNECT_ERR: 335544722,
      /** Error while listening for an incoming connection. */
      NET_CONNECT_LISTEN_ERR: 335544723,
      /** Failed to establish a secondary connection for event processing. */
      NET_EVENT_CONNECT_ERR: 335544724,
      /** Error while listening for an incoming event connection request. */
      NET_EVENT_LISTEN_ERR: 335544725,
      /** Error reading data from the connection. */
      NET_READ_ERR: 335544726,
      /** Error writing data to the connection. */
      NET_WRITE_ERR: 335544727,
      /** Cannot deactivate index used by an integrity constraint */
      INTEG_INDEX_DEACTIVATE: 335544728,
      /** Cannot deactivate index used by a PRIMARY/UNIQUE constraint */
      INTEG_DEACTIVATE_PRIMARY: 335544729,
      /** Client/Server Express not supported in this release */
      CSE_NOT_SUPPORTED: 335544730,
      TRA_MUST_SWEEP: 335544731,
      /** Access to databases on file servers is not supported. */
      UNSUPPORTED_NETWORK_DRIVE: 335544732,
      /** Error while trying to create file */
      IO_CREATE_ERR: 335544733,
      /** Error while trying to open file */
      IO_OPEN_ERR: 335544734,
      /** Error while trying to close file */
      IO_CLOSE_ERR: 335544735,
      /** Error while trying to read from file */
      IO_READ_ERR: 335544736,
      /** Error while trying to write to file */
      IO_WRITE_ERR: 335544737,
      /** Error while trying to delete file */
      IO_DELETE_ERR: 335544738,
      /** Error while trying to access file */
      IO_ACCESS_ERR: 335544739,
      /** A fatal exception occurred during the execution of a user defined function. */
      UDF_EXCEPTION: 335544740,
      /** connection lost to database */
      LOST_DB_CONNECTION: 335544741,
      /** User cannot write to RDB$USER_PRIVILEGES */
      NO_WRITE_USER_PRIV: 335544742,
      /** token size exceeds limit */
      TOKEN_TOO_LONG: 335544743,
      /** Maximum user count exceeded. Contact your database administrator. */
      MAX_ATT_EXCEEDED: 335544744,
      /** Your login @1 is same as one of the SQL role name. Ask your database administrator to set up a valid Firebird login. */
      LOGIN_SAME_AS_ROLE_NAME: 335544745,
      /** "REFERENCES table" without "(column)" requires PRIMARY KEY on referenced table */
      REFTABLE_REQUIRES_PK: 335544746,
      /** The username entered is too long. Maximum length is 31 bytes. */
      USRNAME_TOO_LONG: 335544747,
      /** The password specified is too long. Maximum length is 8 bytes. */
      PASSWORD_TOO_LONG: 335544748,
      /** A username is required for this operation. */
      USRNAME_REQUIRED: 335544749,
      /** A password is required for this operation */
      PASSWORD_REQUIRED: 335544750,
      /** The network protocol specified is invalid */
      BAD_PROTOCOL: 335544751,
      /** A duplicate user name was found in the security database */
      DUP_USRNAME_FOUND: 335544752,
      /** The user name specified was not found in the security database */
      USRNAME_NOT_FOUND: 335544753,
      /** An error occurred while attempting to add the user. */
      ERROR_ADDING_SEC_RECORD: 335544754,
      /** An error occurred while attempting to modify the user record. */
      ERROR_MODIFYING_SEC_RECORD: 335544755,
      /** An error occurred while attempting to delete the user record. */
      ERROR_DELETING_SEC_RECORD: 335544756,
      /** An error occurred while updating the security database. */
      ERROR_UPDATING_SEC_DB: 335544757,
      /** sort record size of @1 bytes is too big */
      SORT_REC_SIZE_ERR: 335544758,
      /** can not define a not null column with NULL as default value */
      BAD_DEFAULT_VALUE: 335544759,
      /** invalid clause --- '@1' */
      INVALID_CLAUSE: 335544760,
      /** too many open handles to database */
      TOO_MANY_HANDLES: 335544761,
      /** size of optimizer block exceeded */
      OPTIMIZER_BLK_EXC: 335544762,
      /** a string constant is delimited by double quotes */
      INVALID_STRING_CONSTANT: 335544763,
      /** DATE must be changed to TIMESTAMP */
      TRANSITIONAL_DATE: 335544764,
      /** attempted update on read-only database */
      READ_ONLY_DATABASE: 335544765,
      /** SQL dialect @1 is not supported in this database */
      MUST_BE_DIALECT_2_AND_UP: 335544766,
      /** A fatal exception occurred during the execution of a blob filter. */
      BLOB_FILTER_EXCEPTION: 335544767,
      /** Access violation. The code attempted to access a virtual address without privilege to do so. */
      EXCEPTION_ACCESS_VIOLATION: 335544768,
      /** Datatype misalignment. The attempted to read or write a value that was not stored on a memory boundary. */
      EXCEPTION_DATATYPE_MISSALIGNMENT: 335544769,
      /** Array bounds exceeded. The code attempted to access an array element that is out of bounds. */
      EXCEPTION_ARRAY_BOUNDS_EXCEEDED: 335544770,
      /** Float denormal operand. One of the floating-point operands is too small to represent a standard float value. */
      EXCEPTION_FLOAT_DENORMAL_OPERAND: 335544771,
      /** Floating-point divide by zero. The code attempted to divide a floating-point value by zero. */
      EXCEPTION_FLOAT_DIVIDE_BY_ZERO: 335544772,
      /** Floating-point inexact result. The result of a floating-point operation cannot be represented as a decimal fraction. */
      EXCEPTION_FLOAT_INEXACT_RESULT: 335544773,
      /** Floating-point invalid operand. An indeterminant error occurred during a floating-point operation. */
      EXCEPTION_FLOAT_INVALID_OPERAND: 335544774,
      /** Floating-point overflow. The exponent of a floating-point operation is greater than the magnitude allowed. */
      EXCEPTION_FLOAT_OVERFLOW: 335544775,
      /** Floating-point stack check. The stack overflowed or underflowed as the result of a floating-point operation. */
      EXCEPTION_FLOAT_STACK_CHECK: 335544776,
      /** Floating-point underflow. The exponent of a floating-point operation is less than the magnitude allowed. */
      EXCEPTION_FLOAT_UNDERFLOW: 335544777,
      /** Integer divide by zero. The code attempted to divide an integer value by an integer divisor of zero. */
      EXCEPTION_INTEGER_DIVIDE_BY_ZERO: 335544778,
      /** Integer overflow. The result of an integer operation caused the most significant bit of the result to carry. */
      EXCEPTION_INTEGER_OVERFLOW: 335544779,
      /** An exception occurred that does not have a description. Exception number @1. */
      EXCEPTION_UNKNOWN: 335544780,
      /** Stack overflow. The resource requirements of the runtime stack have exceeded the memory available to it. */
      EXCEPTION_STACK_OVERFLOW: 335544781,
      /** Segmentation Fault. The code attempted to access memory without privileges. */
      EXCEPTION_SIGSEGV: 335544782,
      /** Illegal Instruction. The Code attempted to perform an illegal operation. */
      EXCEPTION_SIGILL: 335544783,
      /** Bus Error. The Code caused a system bus error. */
      EXCEPTION_SIGBUS: 335544784,
      /** Floating Point Error. The Code caused an Arithmetic Exception or a floating point exception. */
      EXCEPTION_SIGFPE: 335544785,
      /** Cannot delete rows from external files. */
      EXT_FILE_DELETE: 335544786,
      /** Cannot update rows in external files. */
      EXT_FILE_MODIFY: 335544787,
      /** Unable to perform operation */
      ADM_TASK_DENIED: 335544788,
      /** Specified EXTRACT part does not exist in input datatype */
      EXTRACT_INPUT_MISMATCH: 335544789,
      /** Service @1 requires SYSDBA permissions. Reattach to the Service Manager using the SYSDBA account. */
      INSUFFICIENT_SVC_PRIVILEGES: 335544790,
      /** The file @1 is currently in use by another process. Try again later. */
      FILE_IN_USE: 335544791,
      /** Cannot attach to services manager */
      SERVICE_ATT_ERR: 335544792,
      /** Metadata update statement is not allowed by the current database SQL dialect @1 */
      DDL_NOT_ALLOWED_BY_DB_SQL_DIAL: 335544793,
      /** operation was cancelled */
      CANCELLED: 335544794,
      /** unexpected item in service parameter block, expected @1 */
      UNEXP_SPB_FORM: 335544795,
      /** Client SQL dialect @1 does not support reference to @2 datatype */
      SQL_DIALECT_DATATYPE_UNSUPPORT: 335544796,
      /** user name and password are required while attaching to the services manager */
      SVCNOUSER: 335544797,
      /** You created an indirect dependency on uncommitted metadata. You must roll back the current transaction. */
      DEPEND_ON_UNCOMMITTED_REL: 335544798,
      /** The service name was not specified. */
      SVC_NAME_MISSING: 335544799,
      /** Too many Contexts of Relation/Procedure/Views. Maximum allowed is 256 */
      TOO_MANY_CONTEXTS: 335544800,
      /** data type not supported for arithmetic */
      DATYPE_NOTSUP: 335544801,
      /** Database dialect being changed from 3 to 1 */
      DIALECT_RESET_WARNING: 335544802,
      /** Database dialect not changed. */
      DIALECT_NOT_CHANGED: 335544803,
      /** Unable to create database @1 */
      DATABASE_CREATE_FAILED: 335544804,
      /** Database dialect @1 is not a valid dialect. */
      INV_DIALECT_SPECIFIED: 335544805,
      /** Valid database dialects are @1. */
      VALID_DB_DIALECTS: 335544806,
      /** SQL warning code = @1 */
      SQLWARN: 335544807,
      /** DATE data type is now called TIMESTAMP */
      DTYPE_RENAMED: 335544808,
      /** Function @1 is in @2, which is not in a permitted directory for external functions. */
      EXTERN_FUNC_DIR_ERROR: 335544809,
      /** value exceeds the range for valid dates */
      DATE_RANGE_EXCEEDED: 335544810,
      /** passed client dialect @1 is not a valid dialect. */
      INV_CLIENT_DIALECT_SPECIFIED: 335544811,
      /** Valid client dialects are @1. */
      VALID_CLIENT_DIALECTS: 335544812,
      /** Unsupported field type specified in BETWEEN predicate. */
      OPTIMIZER_BETWEEN_ERR: 335544813,
      /** Services functionality will be supported in a later version of the product */
      SERVICE_NOT_SUPPORTED: 335544814,
      /** GENERATOR @1 */
      GENERATOR_NAME: 335544815,
      /** Function @1 */
      UDF_NAME: 335544816,
      /** Invalid parameter to FETCH or FIRST. Only integers >= 0 are allowed. */
      BAD_LIMIT_PARAM: 335544817,
      /** Invalid parameter to OFFSET or SKIP. Only integers >= 0 are allowed. */
      BAD_SKIP_PARAM: 335544818,
      /** File exceeded maximum size of 2GB. Add another database file or use a 64 bit I/O version of Firebird. */
      IO_32BIT_EXCEEDED_ERR: 335544819,
      /** Unable to find savepoint with name @1 in transaction context */
      INVALID_SAVEPOINT: 335544820,
      /** Invalid column position used in the @1 clause */
      DSQL_COLUMN_POS_ERR: 335544821,
      /** Cannot use an aggregate or window function in a WHERE clause, use HAVING (for aggregate only) instead */
      DSQL_AGG_WHERE_ERR: 335544822,
      /** Cannot use an aggregate or window function in a GROUP BY clause */
      DSQL_AGG_GROUP_ERR: 335544823,
      /** Invalid expression in the @1 (not contained in either an aggregate function or the GROUP BY clause) */
      DSQL_AGG_COLUMN_ERR: 335544824,
      /** Invalid expression in the @1 (neither an aggregate function nor a part of the GROUP BY clause) */
      DSQL_AGG_HAVING_ERR: 335544825,
      /** Nested aggregate and window functions are not allowed */
      DSQL_AGG_NESTED_ERR: 335544826,
      /** Invalid argument in EXECUTE STATEMENT - cannot convert to string */
      EXEC_SQL_INVALID_ARG: 335544827,
      /** Wrong request type in EXECUTE STATEMENT '@1' */
      EXEC_SQL_INVALID_REQ: 335544828,
      /** Variable type (position @1) in EXECUTE STATEMENT '@2' INTO does not match returned column type */
      EXEC_SQL_INVALID_VAR: 335544829,
      /** Too many recursion levels of EXECUTE STATEMENT */
      EXEC_SQL_MAX_CALL_EXCEEDED: 335544830,
      /** Use of @1 at location @2 is not allowed by server configuration */
      CONF_ACCESS_DENIED: 335544831,
      /** Cannot change difference file name while database is in backup mode */
      WRONG_BACKUP_STATE: 335544832,
      /** Physical backup is not allowed while Write-Ahead Log is in use */
      WAL_BACKUP_ERR: 335544833,
      /** Cursor is not open */
      CURSOR_NOT_OPEN: 335544834,
      /** Target shutdown mode is invalid for database "@1" */
      BAD_SHUTDOWN_MODE: 335544835,
      /** Concatenation overflow. Resulting string cannot exceed 32765 bytes in length. */
      CONCAT_OVERFLOW: 335544836,
      /** Invalid offset parameter @1 to SUBSTRING. Only positive integers are allowed. */
      BAD_SUBSTRING_OFFSET: 335544837,
      /** Foreign key reference target does not exist */
      FOREIGN_KEY_TARGET_DOESNT_EXIST: 335544838,
      /** Foreign key references are present for the record */
      FOREIGN_KEY_REFERENCES_PRESENT: 335544839,
      /** cannot update */
      NO_UPDATE: 335544840,
      /** Cursor is already open */
      CURSOR_ALREADY_OPEN: 335544841,
      /** @1 */
      STACK_TRACE: 335544842,
      /** Context variable '@1' is not found in namespace '@2' */
      CTX_VAR_NOT_FOUND: 335544843,
      /** Invalid namespace name '@1' passed to @2 */
      CTX_NAMESPACE_INVALID: 335544844,
      /** Too many context variables */
      CTX_TOO_BIG: 335544845,
      /** Invalid argument passed to @1 */
      CTX_BAD_ARGUMENT: 335544846,
      /** BLR syntax error. Identifier @1... is too long */
      IDENTIFIER_TOO_LONG: 335544847,
      /** exception @1 */
      EXCEPT2: 335544848,
      /** Malformed string */
      MALFORMED_STRING: 335544849,
      /** Output parameter mismatch for procedure @1 */
      PRC_OUT_PARAM_MISMATCH: 335544850,
      /** Unexpected end of command - line @1, column @2 */
      COMMAND_END_ERR2: 335544851,
      /** partner index segment no @1 has incompatible data type */
      PARTNER_IDX_INCOMPAT_TYPE: 335544852,
      /** Invalid length parameter @1 to SUBSTRING. Negative integers are not allowed. */
      BAD_SUBSTRING_LENGTH: 335544853,
      /** CHARACTER SET @1 is not installed */
      CHARSET_NOT_INSTALLED: 335544854,
      /** COLLATION @1 for CHARACTER SET @2 is not installed */
      COLLATION_NOT_INSTALLED: 335544855,
      /** connection shutdown */
      ATT_SHUTDOWN: 335544856,
      /** Maximum BLOB size exceeded */
      BLOBTOOBIG: 335544857,
      /** Can't have relation with only computed fields or constraints */
      MUST_HAVE_PHYS_FIELD: 335544858,
      /** Time precision exceeds allowed range (0-@1) */
      INVALID_TIME_PRECISION: 335544859,
      /** Unsupported conversion to target type BLOB (subtype @1) */
      BLOB_CONVERT_ERROR: 335544860,
      /** Unsupported conversion to target type ARRAY */
      ARRAY_CONVERT_ERROR: 335544861,
      /** Stream does not support record locking */
      RECORD_LOCK_NOT_SUPP: 335544862,
      /** Cannot create foreign key constraint @1. Partner index does not exist or is inactive. */
      PARTNER_IDX_NOT_FOUND: 335544863,
      /** Transactions count exceeded. Perform backup and restore to make database operable again */
      TRA_NUM_EXC: 335544864,
      /** Column has been unexpectedly deleted */
      FIELD_DISAPPEARED: 335544865,
      /** @1 cannot depend on @2 */
      MET_WRONG_GTT_SCOPE: 335544866,
      /** Blob sub_types bigger than 1 (text) are for internal use only */
      SUBTYPE_FOR_INTERNAL_USE: 335544867,
      /** Procedure @1 is not selectable (it does not contain a SUSPEND statement) */
      ILLEGAL_PRC_TYPE: 335544868,
      /** Datatype @1 is not supported for sorting operation */
      INVALID_SORT_DATATYPE: 335544869,
      /** COLLATION @1 */
      COLLATION_NAME: 335544870,
      /** DOMAIN @1 */
      DOMAIN_NAME: 335544871,
      /** domain @1 is not defined */
      DOMNOTDEF: 335544872,
      /** Array data type can use up to @1 dimensions */
      ARRAY_MAX_DIMENSIONS: 335544873,
      /** A multi database transaction cannot span more than @1 databases */
      MAX_DB_PER_TRANS_ALLOWED: 335544874,
      /** Bad debug info format */
      BAD_DEBUG_FORMAT: 335544875,
      /** Error while parsing procedure @1's BLR */
      BAD_PROC_BLR: 335544876,
      /** index key too big */
      KEY_TOO_BIG: 335544877,
      /** concurrent transaction number is @1 */
      CONCURRENT_TRANSACTION: 335544878,
      /** validation error for variable @1, value "@2" */
      NOT_VALID_FOR_VAR: 335544879,
      /** validation error for @1, value "@2" */
      NOT_VALID_FOR: 335544880,
      /** Difference file name should be set explicitly for database on raw device */
      NEED_DIFFERENCE: 335544881,
      /** Login name too long (@1 characters, maximum allowed @2) */
      LONG_LOGIN: 335544882,
      /** column @1 is not defined in procedure @2 */
      FLDNOTDEF2: 335544883,
      /** Invalid SIMILAR TO pattern */
      INVALID_SIMILAR_PATTERN: 335544884,
      /** Invalid TEB format */
      BAD_TEB_FORM: 335544885,
      /** Found more than one transaction isolation in TPB */
      TPB_MULTIPLE_TXN_ISOLATION: 335544886,
      /** Table reservation lock type @1 requires table name before in TPB */
      TPB_RESERV_BEFORE_TABLE: 335544887,
      /** Found more than one @1 specification in TPB */
      TPB_MULTIPLE_SPEC: 335544888,
      /** Option @1 requires READ COMMITTED isolation in TPB */
      TPB_OPTION_WITHOUT_RC: 335544889,
      /** Option @1 is not valid if @2 was used previously in TPB */
      TPB_CONFLICTING_OPTIONS: 335544890,
      /** Table name length missing after table reservation @1 in TPB */
      TPB_RESERV_MISSING_TLEN: 335544891,
      /** Table name length @1 is too long after table reservation @2 in TPB */
      TPB_RESERV_LONG_TLEN: 335544892,
      /** Table name length @1 without table name after table reservation @2 in TPB */
      TPB_RESERV_MISSING_TNAME: 335544893,
      /** Table name length @1 goes beyond the remaining TPB size after table reservation @2 */
      TPB_RESERV_CORRUP_TLEN: 335544894,
      /** Table name length is zero after table reservation @1 in TPB */
      TPB_RESERV_NULL_TLEN: 335544895,
      /** Table or view @1 not defined in system tables after table reservation @2 in TPB */
      TPB_RESERV_RELNOTFOUND: 335544896,
      /** Base table or view @1 for view @2 not defined in system tables after table reservation @3 in TPB */
      TPB_RESERV_BASERELNOTFOUND: 335544897,
      /** Option length missing after option @1 in TPB */
      TPB_MISSING_LEN: 335544898,
      /** Option length @1 without value after option @2 in TPB */
      TPB_MISSING_VALUE: 335544899,
      /** Option length @1 goes beyond the remaining TPB size after option @2 */
      TPB_CORRUPT_LEN: 335544900,
      /** Option length is zero after table reservation @1 in TPB */
      TPB_NULL_LEN: 335544901,
      /** Option length @1 exceeds the range for option @2 in TPB */
      TPB_OVERFLOW_LEN: 335544902,
      /** Option value @1 is invalid for the option @2 in TPB */
      TPB_INVALID_VALUE: 335544903,
      /** Preserving previous table reservation @1 for table @2, stronger than new @3 in TPB */
      TPB_RESERV_STRONGER_WNG: 335544904,
      /** Table reservation @1 for table @2 already specified and is stronger than new @3 in TPB */
      TPB_RESERV_STRONGER: 335544905,
      /** Table reservation reached maximum recursion of @1 when expanding views in TPB */
      TPB_RESERV_MAX_RECURSION: 335544906,
      /** Table reservation in TPB cannot be applied to @1 because it's a virtual table */
      TPB_RESERV_VIRTUALTBL: 335544907,
      /** Table reservation in TPB cannot be applied to @1 because it's a system table */
      TPB_RESERV_SYSTBL: 335544908,
      /** Table reservation @1 or @2 in TPB cannot be applied to @3 because it's a temporary table */
      TPB_RESERV_TEMPTBL: 335544909,
      /** Cannot set the transaction in read only mode after a table reservation isc_tpb_lock_write in TPB */
      TPB_READTXN_AFTER_WRITELOCK: 335544910,
      /** Cannot take a table reservation isc_tpb_lock_write in TPB because the transaction is in read only mode */
      TPB_WRITELOCK_AFTER_READTXN: 335544911,
      /** value exceeds the range for a valid time */
      TIME_RANGE_EXCEEDED: 335544912,
      /** value exceeds the range for valid timestamps */
      DATETIME_RANGE_EXCEEDED: 335544913,
      /** string right truncation */
      STRING_TRUNCATION: 335544914,
      /** blob truncation when converting to a string: length limit exceeded */
      BLOB_TRUNCATION: 335544915,
      /** numeric value is out of range */
      NUMERIC_OUT_OF_RANGE: 335544916,
      /** Firebird shutdown is still in progress after the specified timeout */
      SHUTDOWN_TIMEOUT: 335544917,
      /** Attachment handle is busy */
      ATT_HANDLE_BUSY: 335544918,
      /** Bad written UDF detected: pointer returned in FREE_IT function was not allocated by ib_util_malloc */
      BAD_UDF_FREEIT: 335544919,
      /** External Data Source provider '@1' not found */
      EDS_PROVIDER_NOT_FOUND: 335544920,
      /** Execute statement error at @1 : @2Data source : @3 */
      EDS_CONNECTION: 335544921,
      /** Execute statement preprocess SQL error */
      EDS_PREPROCESS: 335544922,
      /** Statement expected */
      EDS_STMT_EXPECTED: 335544923,
      /** Parameter name expected */
      EDS_PRM_NAME_EXPECTED: 335544924,
      /** Unclosed comment found near '@1' */
      EDS_UNCLOSED_COMMENT: 335544925,
      /** Execute statement error at @1 : @2Statement : @3 Data source : @4 */
      EDS_STATEMENT: 335544926,
      /** Input parameters mismatch */
      EDS_INPUT_PRM_MISMATCH: 335544927,
      /** Output parameters mismatch */
      EDS_OUTPUT_PRM_MISMATCH: 335544928,
      /** Input parameter '@1' have no value set */
      EDS_INPUT_PRM_NOT_SET: 335544929,
      /** BLR stream length @1 exceeds implementation limit @2 */
      TOO_BIG_BLR: 335544930,
      /** Monitoring table space exhausted */
      MONTABEXH: 335544931,
      /** module name or entrypoint could not be found */
      MODNOTFOUND: 335544932,
      /** nothing to cancel */
      NOTHING_TO_CANCEL: 335544933,
      /** ib_util library has not been loaded to deallocate memory returned by FREE_IT function */
      IBUTIL_NOT_LOADED: 335544934,
      /** Cannot have circular dependencies with computed fields */
      CIRCULAR_COMPUTED: 335544935,
      /** Security database error */
      PSW_DB_ERROR: 335544936,
      /** Invalid data type in DATE/TIME/TIMESTAMP addition or subtraction in add_datettime() */
      INVALID_TYPE_DATETIME_OP: 335544937,
      /** Only a TIME value can be added to a DATE value */
      ONLYCAN_ADD_TIMETODATE: 335544938,
      /** Only a DATE value can be added to a TIME value */
      ONLYCAN_ADD_DATETOTIME: 335544939,
      /** TIMESTAMP values can be subtracted only from another TIMESTAMP value */
      ONLYCANSUB_TSTAMPFROMTSTAMP: 335544940,
      /** Only one operand can be of type TIMESTAMP */
      ONLYONEOP_MUSTBE_TSTAMP: 335544941,
      /** Only HOUR, MINUTE, SECOND and MILLISECOND can be extracted from TIME values */
      INVALID_EXTRACTPART_TIME: 335544942,
      /** HOUR, MINUTE, SECOND and MILLISECOND cannot be extracted from DATE values */
      INVALID_EXTRACTPART_DATE: 335544943,
      /** Invalid argument for EXTRACT() not being of DATE/TIME/TIMESTAMP type */
      INVALIDARG_EXTRACT: 335544944,
      /** Arguments for @1 must be integral types or NUMERIC/DECIMAL without scale */
      SYSF_ARGMUSTBE_EXACT: 335544945,
      /** First argument for @1 must be integral type or floating point type */
      SYSF_ARGMUSTBE_EXACT_OR_FP: 335544946,
      /** Human readable UUID argument for @1 must be of string type */
      SYSF_ARGVIOLATES_UUIDTYPE: 335544947,
      /** Human readable UUID argument for @2 must be of exact length @1 */
      SYSF_ARGVIOLATES_UUIDLEN: 335544948,
      /** Human readable UUID argument for @3 must have "-" at position @2 instead of "@1" */
      SYSF_ARGVIOLATES_UUIDFMT: 335544949,
      /** Human readable UUID argument for @3 must have hex digit at position @2 instead of "@1" */
      SYSF_ARGVIOLATES_GUIDIGITS: 335544950,
      /** Only HOUR, MINUTE, SECOND and MILLISECOND can be added to TIME values in @1 */
      SYSF_INVALID_ADDPART_TIME: 335544951,
      /** Invalid data type in addition of part to DATE/TIME/TIMESTAMP in @1 */
      SYSF_INVALID_ADD_DATETIME: 335544952,
      /** Invalid part @1 to be added to a DATE/TIME/TIMESTAMP value in @2 */
      SYSF_INVALID_ADDPART_DTIME: 335544953,
      /** Expected DATE/TIME/TIMESTAMP type in evlDateAdd() result */
      SYSF_INVALID_ADD_DTIME_RC: 335544954,
      /** Expected DATE/TIME/TIMESTAMP type as first and second argument to @1 */
      SYSF_INVALID_DIFF_DTIME: 335544955,
      /** The result of TIME-<value> in @1 cannot be expressed in YEAR, MONTH, DAY or WEEK */
      SYSF_INVALID_TIMEDIFF: 335544956,
      /** The result of TIME-TIMESTAMP or TIMESTAMP-TIME in @1 cannot be expressed in HOUR, MINUTE, SECOND or MILLISECOND */
      SYSF_INVALID_TSTAMPTIMEDIFF: 335544957,
      /** The result of DATE-TIME or TIME-DATE in @1 cannot be expressed in HOUR, MINUTE, SECOND and MILLISECOND */
      SYSF_INVALID_DATETIMEDIFF: 335544958,
      /** Invalid part @1 to express the difference between two DATE/TIME/TIMESTAMP values in @2 */
      SYSF_INVALID_DIFFPART: 335544959,
      /** Argument for @1 must be positive */
      SYSF_ARGMUSTBE_POSITIVE: 335544960,
      /** Base for @1 must be positive */
      SYSF_BASEMUSTBE_POSITIVE: 335544961,
      /** Argument #@1 for @2 must be zero or positive */
      SYSF_ARGNMUSTBE_NONNEG: 335544962,
      /** Argument #@1 for @2 must be positive */
      SYSF_ARGNMUSTBE_POSITIVE: 335544963,
      /** Base for @1 cannot be zero if exponent is negative */
      SYSF_INVALID_ZEROPOWNEG: 335544964,
      /** Base for @1 cannot be negative if exponent is not an integral value */
      SYSF_INVALID_NEGPOWFP: 335544965,
      /** The numeric scale must be between -128 and 127 in @1 */
      SYSF_INVALID_SCALE: 335544966,
      /** Argument for @1 must be zero or positive */
      SYSF_ARGMUSTBE_NONNEG: 335544967,
      /** Binary UUID argument for @1 must be of string type */
      SYSF_BINUUID_MUSTBE_STR: 335544968,
      /** Binary UUID argument for @2 must use @1 bytes */
      SYSF_BINUUID_WRONGSIZE: 335544969,
      /** Missing required item @1 in service parameter block */
      MISSING_REQUIRED_SPB: 335544970,
      /** @1 server is shutdown */
      NET_SERVER_SHUTDOWN: 335544971,
      /** Invalid connection string */
      BAD_CONN_STR: 335544972,
      /** Unrecognized events block */
      BAD_EPB_FORM: 335544973,
      /** Could not start first worker thread - shutdown server */
      NO_THREADS: 335544974,
      /** Timeout occurred while waiting for a secondary connection for event processing */
      NET_EVENT_CONNECT_TIMEOUT: 335544975,
      /** Argument for @1 must be different than zero */
      SYSF_ARGMUSTBE_NONZERO: 335544976,
      /** Argument for @1 must be in the range [-1, 1] */
      SYSF_ARGMUSTBE_RANGE_INC1_1: 335544977,
      /** Argument for @1 must be greater or equal than one */
      SYSF_ARGMUSTBE_GTEQ_ONE: 335544978,
      /** Argument for @1 must be in the range ]-1, 1[ */
      SYSF_ARGMUSTBE_RANGE_EXC1_1: 335544979,
      /** Incorrect parameters provided to internal function @1 */
      INTERNAL_REJECTED_PARAMS: 335544980,
      /** Floating point overflow in built-in function @1 */
      SYSF_FP_OVERFLOW: 335544981,
      /** Floating point overflow in result from UDF @1 */
      UDF_FP_OVERFLOW: 335544982,
      /** Invalid floating point value returned by UDF @1 */
      UDF_FP_NAN: 335544983,
      /** Shared memory area is probably already created by another engine instance in another Windows session */
      INSTANCE_CONFLICT: 335544984,
      /** No free space found in temporary directories */
      OUT_OF_TEMP_SPACE: 335544985,
      /** Explicit transaction control is not allowed */
      EDS_EXPL_TRAN_CTRL: 335544986,
      /** Use of TRUSTED switches in spb_command_line is prohibited */
      NO_TRUSTED_SPB: 335544987,
      /** PACKAGE @1 */
      PACKAGE_NAME: 335544988,
      /** Cannot make field @1 of table @2 NOT NULL because there are NULLs present */
      CANNOT_MAKE_NOT_NULL: 335544989,
      /** Feature @1 is not supported anymore */
      FEATURE_REMOVED: 335544990,
      /** VIEW @1 */
      VIEW_NAME: 335544991,
      /** Can not access lock files directory @1 */
      LOCK_DIR_ACCESS: 335544992,
      /** Fetch option @1 is invalid for a non-scrollable cursor */
      INVALID_FETCH_OPTION: 335544993,
      /** Error while parsing function @1's BLR */
      BAD_FUN_BLR: 335544994,
      /** Cannot execute function @1 of the unimplemented package @2 */
      FUNC_PACK_NOT_IMPLEMENTED: 335544995,
      /** Cannot execute procedure @1 of the unimplemented package @2 */
      PROC_PACK_NOT_IMPLEMENTED: 335544996,
      /** External function @1 not returned by the external engine plugin @2 */
      EEM_FUNC_NOT_RETURNED: 335544997,
      /** External procedure @1 not returned by the external engine plugin @2 */
      EEM_PROC_NOT_RETURNED: 335544998,
      /** External trigger @1 not returned by the external engine plugin @2 */
      EEM_TRIG_NOT_RETURNED: 335544999,
      /** Incompatible plugin version @1 for external engine @2 */
      EEM_BAD_PLUGIN_VER: 335545e3,
      /** External engine @1 not found */
      EEM_ENGINE_NOTFOUND: 335545001,
      /** Attachment is in use */
      ATTACHMENT_IN_USE: 335545002,
      /** Transaction is in use */
      TRANSACTION_IN_USE: 335545003,
      /** Error loading plugin @1 */
      PMAN_CANNOT_LOAD_PLUGIN: 335545004,
      /** Loadable module @1 not found */
      PMAN_MODULE_NOTFOUND: 335545005,
      /** Standard plugin entrypoint does not exist in module @1 */
      PMAN_ENTRYPOINT_NOTFOUND: 335545006,
      /** Module @1 exists but can not be loaded */
      PMAN_MODULE_BAD: 335545007,
      /** Module @1 does not contain plugin @2 type @3 */
      PMAN_PLUGIN_NOTFOUND: 335545008,
      /** Invalid usage of context namespace DDL_TRIGGER */
      SYSF_INVALID_TRIG_NAMESPACE: 335545009,
      /** Value is NULL but isNull parameter was not informed */
      UNEXPECTED_NULL: 335545010,
      /** Type @1 is incompatible with BLOB */
      TYPE_NOTCOMPAT_BLOB: 335545011,
      /** Invalid date */
      INVALID_DATE_VAL: 335545012,
      /** Invalid time */
      INVALID_TIME_VAL: 335545013,
      /** Invalid timestamp */
      INVALID_TIMESTAMP_VAL: 335545014,
      /** Invalid index @1 in function @2 */
      INVALID_INDEX_VAL: 335545015,
      /** @1 */
      FORMATTED_EXCEPTION: 335545016,
      /** Asynchronous call is already running for this attachment */
      ASYNC_ACTIVE: 335545017,
      /** Function @1 is private to package @2 */
      PRIVATE_FUNCTION: 335545018,
      /** Procedure @1 is private to package @2 */
      PRIVATE_PROCEDURE: 335545019,
      /** Request can't access new records in relation @1 and should be recompiled */
      REQUEST_OUTDATED: 335545020,
      /** invalid events id (handle) */
      BAD_EVENTS_HANDLE: 335545021,
      /** Cannot copy statement @1 */
      CANNOT_COPY_STMT: 335545022,
      /** Invalid usage of boolean expression */
      INVALID_BOOLEAN_USAGE: 335545023,
      /** Arguments for @1 cannot both be zero */
      SYSF_ARGSCANT_BOTH_BE_ZERO: 335545024,
      /** missing service ID in spb */
      SPB_NO_ID: 335545025,
      /** External BLR message mismatch: invalid null descriptor at field @1 */
      EE_BLR_MISMATCH_NULL: 335545026,
      /** External BLR message mismatch: length = @1, expected @2 */
      EE_BLR_MISMATCH_LENGTH: 335545027,
      /** Subscript @1 out of bounds [@2, @3] */
      SS_OUT_OF_BOUNDS: 335545028,
      /** Install incomplete. To complete security database initialization please CREATE USER. For details read doc/README.security_database.txt. */
      MISSING_DATA_STRUCTURES: 335545029,
      /** @1 operation is not allowed for system table @2 */
      PROTECT_SYS_TAB: 335545030,
      /** Libtommath error code @1 in function @2 */
      LIBTOMMATH_GENERIC: 335545031,
      /** unsupported BLR version (expected between @1 and @2, encountered @3) */
      WROBLRVER2: 335545032,
      /** expected length @1, actual @2 */
      TRUNC_LIMITS: 335545033,
      /** Wrong info requested in isc_svc_query() for anonymous service */
      INFO_ACCESS: 335545034,
      /** No isc_info_svc_stdin in user request, but service thread requested stdin data */
      SVC_NO_STDIN: 335545035,
      /** Start request for anonymous service is impossible */
      SVC_START_FAILED: 335545036,
      /** All services except for getting server log require switches */
      SVC_NO_SWITCHES: 335545037,
      /** Size of stdin data is more than was requested from client */
      SVC_BAD_SIZE: 335545038,
      /** Crypt plugin @1 failed to load */
      NO_CRYPT_PLUGIN: 335545039,
      /** Length of crypt plugin name should not exceed @1 bytes */
      CP_NAME_TOO_LONG: 335545040,
      /** Crypt failed - already crypting database */
      CP_PROCESS_ACTIVE: 335545041,
      /** Crypt failed - database is already in requested state */
      CP_ALREADY_CRYPTED: 335545042,
      /** Missing crypt plugin, but page appears encrypted */
      DECRYPT_ERROR: 335545043,
      /** No providers loaded */
      NO_PROVIDERS: 335545044,
      /** NULL data with non-zero SPB length */
      NULL_SPB: 335545045,
      /** Maximum (@1) number of arguments exceeded for function @2 */
      MAX_ARGS_EXCEEDED: 335545046,
      /** External BLR message mismatch: names count = @1, blr count = @2 */
      EE_BLR_MISMATCH_NAMES_COUNT: 335545047,
      /** External BLR message mismatch: name @1 not found */
      EE_BLR_MISMATCH_NAME_NOT_FOUND: 335545048,
      /** Invalid resultset interface */
      BAD_RESULT_SET: 335545049,
      /** Message length passed from user application does not match set of columns */
      WRONG_MESSAGE_LENGTH: 335545050,
      /** Resultset is missing output format information */
      NO_OUTPUT_FORMAT: 335545051,
      /** Message metadata not ready - item @1 is not finished */
      ITEM_FINISH: 335545052,
      /** Missing configuration file: @1 */
      MISS_CONFIG: 335545053,
      /** @1: illegal line <@2> */
      CONF_LINE: 335545054,
      /** Invalid include operator in @1 for <@2> */
      CONF_INCLUDE: 335545055,
      /** Include depth too big */
      INCLUDE_DEPTH: 335545056,
      /** File to include not found */
      INCLUDE_MISS: 335545057,
      /** Only the owner can change the ownership */
      PROTECT_OWNERSHIP: 335545058,
      /** undefined variable number */
      BADVARNUM: 335545059,
      /** Missing security context for @1 */
      SEC_CONTEXT: 335545060,
      /** Missing segment @1 in multisegment connect block parameter */
      MULTI_SEGMENT: 335545061,
      /** Different logins in connect and attach packets - client library error */
      LOGIN_CHANGED: 335545062,
      /** Exceeded exchange limit during authentication handshake */
      AUTH_HANDSHAKE_LIMIT: 335545063,
      /** Incompatible wire encryption levels requested on client and server */
      WIRECRYPT_INCOMPATIBLE: 335545064,
      /** Client attempted to attach unencrypted but wire encryption is required */
      MISS_WIRECRYPT: 335545065,
      /** Client attempted to start wire encryption using unknown key @1 */
      WIRECRYPT_KEY: 335545066,
      /** Client attempted to start wire encryption using unsupported plugin @1 */
      WIRECRYPT_PLUGIN: 335545067,
      /** Error getting security database name from configuration file */
      SECDB_NAME: 335545068,
      /** Client authentication plugin is missing required data from server */
      AUTH_DATA: 335545069,
      /** Client authentication plugin expected @2 bytes of @3 from server, got @1 */
      AUTH_DATALENGTH: 335545070,
      /** Attempt to get information about an unprepared dynamic SQL statement. */
      INFO_UNPREPARED_STMT: 335545071,
      /** Problematic key value is @1 */
      IDX_KEY_VALUE: 335545072,
      /** Cannot select virtual table @1 for update WITH LOCK */
      FORUPDATE_VIRTUALTBL: 335545073,
      /** Cannot select system table @1 for update WITH LOCK */
      FORUPDATE_SYSTBL: 335545074,
      /** Cannot select temporary table @1 for update WITH LOCK */
      FORUPDATE_TEMPTBL: 335545075,
      /** System @1 @2 cannot be modified */
      CANT_MODIFY_SYSOBJ: 335545076,
      /** Server misconfigured - contact administrator please */
      SERVER_MISCONFIGURED: 335545077,
      /** Deprecated backward compatibility ALTER ROLE ... SET/DROP AUTO ADMIN mapping may be used only for RDB$ADMIN role */
      ALTER_ROLE: 335545078,
      /** Mapping @1 already exists */
      MAP_ALREADY_EXISTS: 335545079,
      /** Mapping @1 does not exist */
      MAP_NOT_EXISTS: 335545080,
      /** @1 failed when loading mapping cache */
      MAP_LOAD: 335545081,
      /** Invalid name <*> in authentication block */
      MAP_ASTER: 335545082,
      /** Multiple maps found for @1 */
      MAP_MULTI: 335545083,
      /** Undefined mapping result - more than one different results found */
      MAP_UNDEFINED: 335545084,
      /** Incompatible mode of attachment to damaged database */
      BADDPB_DAMAGED_MODE: 335545085,
      /** Attempt to set in database number of buffers which is out of acceptable range [@1:@2] */
      BADDPB_BUFFERS_RANGE: 335545086,
      /** Attempt to temporarily set number of buffers less than @1 */
      BADDPB_TEMP_BUFFERS: 335545087,
      /** Global mapping is not available when database @1 is not present */
      MAP_NODB: 335545088,
      /** Global mapping is not available when table RDB$MAP is not present in database @1 */
      MAP_NOTABLE: 335545089,
      /** Your attachment has no trusted role */
      MISS_TRUSTED_ROLE: 335545090,
      /** Role @1 is invalid or unavailable */
      SET_INVALID_ROLE: 335545091,
      /** Cursor @1 is not positioned in a valid record */
      CURSOR_NOT_POSITIONED: 335545092,
      /** Duplicated user attribute @1 */
      DUP_ATTRIBUTE: 335545093,
      /** There is no privilege for this operation */
      DYN_NO_PRIV: 335545094,
      /** Using GRANT OPTION on @1 not allowed */
      DSQL_CANT_GRANT_OPTION: 335545095,
      /** read conflicts with concurrent update */
      READ_CONFLICT: 335545096,
      /** @1 failed when working with CREATE DATABASE grants */
      CRDB_LOAD: 335545097,
      /** CREATE DATABASE grants check is not possible when database @1 is not present */
      CRDB_NODB: 335545098,
      /** CREATE DATABASE grants check is not possible when table RDB$DB_CREATORS is not present in database @1 */
      CRDB_NOTABLE: 335545099,
      /** Interface @3 version too old: expected @1, found @2 */
      INTERFACE_VERSION_TOO_OLD: 335545100,
      /** Parameter mismatch for function @1 */
      FUN_PARAM_MISMATCH: 335545101,
      /** Error during savepoint backout - transaction invalidated */
      SAVEPOINT_BACKOUT_ERR: 335545102,
      /** Domain used in the PRIMARY KEY constraint of table @1 must be NOT NULL */
      DOMAIN_PRIMARY_KEY_NOTNULL: 335545103,
      /** CHARACTER SET @1 cannot be used as a attachment character set */
      INVALID_ATTACHMENT_CHARSET: 335545104,
      /** Some database(s) were shutdown when trying to read mapping data */
      MAP_DOWN: 335545105,
      /** Error occurred during login, please check server firebird.log for details */
      LOGIN_ERROR: 335545106,
      /** Database already opened with engine instance, incompatible with current */
      ALREADY_OPENED: 335545107,
      /** Invalid crypt key @1 */
      BAD_CRYPT_KEY: 335545108,
      /** Page requires encryption but crypt plugin is missing */
      ENCRYPT_ERROR: 335545109,
      /** Maximum index depth (@1 levels) is reached */
      MAX_IDX_DEPTH: 335545110,
      /** System privilege @1 does not exist */
      WRONG_PRVLG: 335545111,
      /** System privilege @1 is missing */
      MISS_PRVLG: 335545112,
      /** Invalid or missing checksum of encrypted database */
      CRYPT_CHECKSUM: 335545113,
      /** You must have SYSDBA rights at this server */
      NOT_DBA: 335545114,
      /** Cannot open cursor for non-SELECT statement */
      NO_CURSOR: 335545115,
      /** If <window frame bound 1> specifies @1, then <window frame bound 2> shall not specify @2 */
      DSQL_WINDOW_INCOMPAT_FRAMES: 335545116,
      /** RANGE based window with <expr> {PRECEDING | FOLLOWING} cannot have ORDER BY with more than one value */
      DSQL_WINDOW_RANGE_MULTI_KEY: 335545117,
      /** RANGE based window with <offset> PRECEDING/FOLLOWING must have a single ORDER BY key of numerical, date, time or timestamp types */
      DSQL_WINDOW_RANGE_INV_KEY_TYPE: 335545118,
      /** Window RANGE/ROWS/GROUPS PRECEDING/FOLLOWING value must be of a numerical type */
      DSQL_WINDOW_FRAME_VALUE_INV_TYPE: 335545119,
      /** Invalid PRECEDING or FOLLOWING offset in window function: cannot be negative */
      WINDOW_FRAME_VALUE_INVALID: 335545120,
      /** Window @1 not found */
      DSQL_WINDOW_NOT_FOUND: 335545121,
      /** Cannot use PARTITION BY clause while overriding the window @1 */
      DSQL_WINDOW_CANT_OVERR_PART: 335545122,
      /** Cannot use ORDER BY clause while overriding the window @1 which already has an ORDER BY clause */
      DSQL_WINDOW_CANT_OVERR_ORDER: 335545123,
      /** Cannot override the window @1 because it has a frame clause. Tip: it can be used without parenthesis in OVER */
      DSQL_WINDOW_CANT_OVERR_FRAME: 335545124,
      /** Duplicate window definition for @1 */
      DSQL_WINDOW_DUPLICATE: 335545125,
      /** SQL statement is too long. Maximum size is @1 bytes. */
      SQL_TOO_LONG: 335545126,
      /** Config level timeout expired. */
      CFG_STMT_TIMEOUT: 335545127,
      /** Attachment level timeout expired. */
      ATT_STMT_TIMEOUT: 335545128,
      /** Statement level timeout expired. */
      REQ_STMT_TIMEOUT: 335545129,
      /** Killed by database administrator. */
      ATT_SHUT_KILLED: 335545130,
      /** Idle timeout expired. */
      ATT_SHUT_IDLE: 335545131,
      /** Database is shutdown. */
      ATT_SHUT_DB_DOWN: 335545132,
      /** Engine is shutdown. */
      ATT_SHUT_ENGINE: 335545133,
      /** OVERRIDING clause can be used only when an identity column is present in the INSERT's field list for table/view @1 */
      OVERRIDING_WITHOUT_IDENTITY: 335545134,
      /** OVERRIDING SYSTEM VALUE can be used only for identity column defined as 'GENERATED ALWAYS' in INSERT for table/view @1 */
      OVERRIDING_SYSTEM_INVALID: 335545135,
      /** OVERRIDING USER VALUE can be used only for identity column defined as 'GENERATED BY DEFAULT' in INSERT for table/view @1 */
      OVERRIDING_USER_INVALID: 335545136,
      /** OVERRIDING clause should be used when an identity column defined as 'GENERATED ALWAYS' is present in the INSERT's field list for table table/view @1 */
      OVERRIDING_MISSING: 335545137,
      /** DecFloat precision must be 16 or 34 */
      DECPRECISION_ERR: 335545138,
      /** Decimal float divide by zero. The code attempted to divide a DECFLOAT value by zero. */
      DECFLOAT_DIVIDE_BY_ZERO: 335545139,
      /** Decimal float inexact result. The result of an operation cannot be represented as a decimal fraction. */
      DECFLOAT_INEXACT_RESULT: 335545140,
      /** Decimal float invalid operation. An indeterminant error occurred during an operation. */
      DECFLOAT_INVALID_OPERATION: 335545141,
      /** Decimal float overflow. The exponent of a result is greater than the magnitude allowed. */
      DECFLOAT_OVERFLOW: 335545142,
      /** Decimal float underflow. The exponent of a result is less than the magnitude allowed. */
      DECFLOAT_UNDERFLOW: 335545143,
      /** Sub-function @1 has not been defined */
      SUBFUNC_NOTDEF: 335545144,
      /** Sub-procedure @1 has not been defined */
      SUBPROC_NOTDEF: 335545145,
      /** Sub-function @1 has a signature mismatch with its forward declaration */
      SUBFUNC_SIGNAT: 335545146,
      /** Sub-procedure @1 has a signature mismatch with its forward declaration */
      SUBPROC_SIGNAT: 335545147,
      /** Default values for parameters are not allowed in definition of the previously declared sub-function @1 */
      SUBFUNC_DEFVALDECL: 335545148,
      /** Default values for parameters are not allowed in definition of the previously declared sub-procedure @1 */
      SUBPROC_DEFVALDECL: 335545149,
      /** Sub-function @1 was declared but not implemented */
      SUBFUNC_NOT_IMPL: 335545150,
      /** Sub-procedure @1 was declared but not implemented */
      SUBPROC_NOT_IMPL: 335545151,
      /** Invalid HASH algorithm @1 */
      SYSF_INVALID_HASH_ALGORITHM: 335545152,
      /** Expression evaluation error for index @1 on table @2 */
      EXPRESSION_EVAL_INDEX: 335545153,
      /** Invalid decfloat trap state @1 */
      INVALID_DECFLOAT_TRAP: 335545154,
      /** Invalid decfloat rounding mode @1 */
      INVALID_DECFLOAT_ROUND: 335545155,
      /** Invalid part @1 to calculate the @1 of a DATE/TIMESTAMP */
      SYSF_INVALID_FIRST_LAST_PART: 335545156,
      /** Expected DATE/TIMESTAMP value in @1 */
      SYSF_INVALID_DATE_TIMESTAMP: 335545157,
      /** Precision must be from @1 to @2 */
      PRECISION_ERR2: 335545158,
      /** invalid batch handle */
      BAD_BATCH_HANDLE: 335545159,
      /** Bad international character in tag @1 */
      INTL_CHAR: 335545160,
      /** Null data in parameters block with non-zero length */
      NULL_BLOCK: 335545161,
      /** Items working with running service and getting generic server information should not be mixed in single info block */
      MIXED_INFO: 335545162,
      /** Unknown information item, code @1 */
      UNKNOWN_INFO: 335545163,
      /** Wrong version of blob parameters block @1, should be @2 */
      BPB_VERSION: 335545164,
      /** User management plugin is missing or failed to load */
      USER_MANAGER: 335545165,
      /** Missing entrypoint @1 in ICU library */
      ICU_ENTRYPOINT: 335545166,
      /** Could not find acceptable ICU library */
      ICU_LIBRARY: 335545167,
      /** Name @1 not found in system MetadataBuilder */
      METADATA_NAME: 335545168,
      /** Parse to tokens error */
      TOKENS_PARSE: 335545169,
      /** Error opening international conversion descriptor from @1 to @2 */
      ICONV_OPEN: 335545170,
      /** Message @1 is out of range, only @2 messages in batch */
      BATCH_COMPL_RANGE: 335545171,
      /** Detailed error info for message @1 is missing in batch */
      BATCH_COMPL_DETAIL: 335545172,
      /** Compression stream init error @1 */
      DEFLATE_INIT: 335545173,
      /** Decompression stream init error @1 */
      INFLATE_INIT: 335545174,
      /** Segment size (@1) should not exceed 65535 (64K - 1) when using segmented blob */
      BIG_SEGMENT: 335545175,
      /** Invalid blob policy in the batch for @1() call */
      BATCH_POLICY: 335545176,
      /** Can't change default BPB after adding any data to batch */
      BATCH_DEFBPB: 335545177,
      /** Unexpected info buffer structure querying for server batch parameters */
      BATCH_ALIGN: 335545178,
      /** Duplicated segment @1 in multisegment connect block parameter */
      MULTI_SEGMENT_DUP: 335545179,
      /** Plugin not supported by network protocol */
      NON_PLUGIN_PROTOCOL: 335545180,
      /** Error parsing message format */
      MESSAGE_FORMAT: 335545181,
      /** Wrong version of batch parameters block @1, should be @2 */
      BATCH_PARAM_VERSION: 335545182,
      /** Message size (@1) in batch exceeds internal buffer size (@2) */
      BATCH_MSG_LONG: 335545183,
      /** Batch already opened for this statement */
      BATCH_OPEN: 335545184,
      /** Invalid type of statement used in batch */
      BATCH_TYPE: 335545185,
      /** Statement used in batch must have parameters */
      BATCH_PARAM: 335545186,
      /** There are no blobs in associated with batch statement */
      BATCH_BLOBS: 335545187,
      /** appendBlobData() is used to append data to last blob but no such blob was added to the batch */
      BATCH_BLOB_APPEND: 335545188,
      /** Portions of data, passed as blob stream, should have size multiple to the alignment required for blobs */
      BATCH_STREAM_ALIGN: 335545189,
      /** Repeated blob id @1 in registerBlob() */
      BATCH_RPT_BLOB: 335545190,
      /** Blob buffer format error */
      BATCH_BLOB_BUF: 335545191,
      /** Unusable (too small) data remained in @1 buffer */
      BATCH_SMALL_DATA: 335545192,
      /** Blob continuation should not contain BPB */
      BATCH_CONT_BPB: 335545193,
      /** Size of BPB (@1) greater than remaining data (@2) */
      BATCH_BIG_BPB: 335545194,
      /** Size of segment (@1) greater than current BLOB data (@2) */
      BATCH_BIG_SEGMENT: 335545195,
      /** Size of segment (@1) greater than available data (@2) */
      BATCH_BIG_SEG2: 335545196,
      /** Unknown blob ID @1 in the batch message */
      BATCH_BLOB_ID: 335545197,
      /** Internal buffer overflow - batch too big */
      BATCH_TOO_BIG: 335545198,
      /** Numeric literal too long */
      NUM_LITERAL: 335545199,
      /** Error using events in mapping shared memory: @1 */
      MAP_EVENT: 335545200,
      /** Global mapping memory overflow */
      MAP_OVERFLOW: 335545201,
      /** Header page overflow - too many clumplets on it */
      HDR_OVERFLOW: 335545202,
      /** No matching client/server authentication plugins configured for execute statement in embedded datasource */
      VLD_PLUGINS: 335545203,
      /** Missing database encryption key for your attachment */
      DB_CRYPT_KEY: 335545204,
      /** Key holder plugin @1 failed to load */
      NO_KEYHOLDER_PLUGIN: 335545205,
      /** Cannot reset user session */
      SES_RESET_ERR: 335545206,
      /** There are open transactions (@1 active) */
      SES_RESET_OPEN_TRANS: 335545207,
      /** Session was reset with warning(s) */
      SES_RESET_WARN: 335545208,
      /** Transaction is rolled back due to session reset, all changes are lost */
      SES_RESET_TRAN_ROLLBACK: 335545209,
      /** Plugin @1: */
      PLUGIN_NAME: 335545210,
      /** PARAMETER @1 */
      PARAMETER_NAME: 335545211,
      /** Starting page number for file @1 must be @2 or greater */
      FILE_STARTING_PAGE_ERR: 335545212,
      /** Invalid time zone offset: @1 - must use format +/-hours:minutes and be between -14:00 and +14:00 */
      INVALID_TIMEZONE_OFFSET: 335545213,
      /** Invalid time zone region: @1 */
      INVALID_TIMEZONE_REGION: 335545214,
      /** Invalid time zone ID: @1 */
      INVALID_TIMEZONE_ID: 335545215,
      /** Wrong base64 text length @1, should be multiple of 4 */
      TOM_DECODE64LEN: 335545216,
      /** Invalid first parameter datatype - need string or blob */
      TOM_STRBLOB: 335545217,
      /** Error registering @1 - probably bad tomcrypt library */
      TOM_REG: 335545218,
      /** Unknown crypt algorithm @1 in USING clause */
      TOM_ALGORITHM: 335545219,
      /** Should specify mode parameter for symmetric cipher */
      TOM_MODE_MISS: 335545220,
      /** Unknown symmetric crypt mode specified */
      TOM_MODE_BAD: 335545221,
      /** Mode parameter makes no sense for chosen cipher */
      TOM_NO_MODE: 335545222,
      /** Should specify initialization vector (IV) for chosen cipher and/or mode */
      TOM_IV_MISS: 335545223,
      /** Initialization vector (IV) makes no sense for chosen cipher and/or mode */
      TOM_NO_IV: 335545224,
      /** Invalid counter endianess @1 */
      TOM_CTRTYPE_BAD: 335545225,
      /** Counter endianess parameter is not used in mode @1 */
      TOM_NO_CTRTYPE: 335545226,
      /** Too big counter value @1, maximum @2 can be used */
      TOM_CTR_BIG: 335545227,
      /** Counter length/value parameter is not used with @1 @2 */
      TOM_NO_CTR: 335545228,
      /** Invalid initialization vector (IV) length @1, need @2 */
      TOM_IV_LENGTH: 335545229,
      /** TomCrypt library error: @1 */
      TOM_ERROR: 335545230,
      /** Starting PRNG yarrow */
      TOM_YARROW_START: 335545231,
      /** Setting up PRNG yarrow */
      TOM_YARROW_SETUP: 335545232,
      /** Initializing @1 mode */
      TOM_INIT_MODE: 335545233,
      /** Encrypting in @1 mode */
      TOM_CRYPT_MODE: 335545234,
      /** Decrypting in @1 mode */
      TOM_DECRYPT_MODE: 335545235,
      /** Initializing cipher @1 */
      TOM_INIT_CIP: 335545236,
      /** Encrypting using cipher @1 */
      TOM_CRYPT_CIP: 335545237,
      /** Decrypting using cipher @1 */
      TOM_DECRYPT_CIP: 335545238,
      /** Setting initialization vector (IV) for @1 */
      TOM_SETUP_CIP: 335545239,
      /** Invalid initialization vector (IV) length @1, need 8 or 12 */
      TOM_SETUP_CHACHA: 335545240,
      /** Encoding @1 */
      TOM_ENCODE: 335545241,
      /** Decoding @1 */
      TOM_DECODE: 335545242,
      /** Importing RSA key */
      TOM_RSA_IMPORT: 335545243,
      /** Invalid OAEP packet */
      TOM_OAEP: 335545244,
      /** Unknown hash algorithm @1 */
      TOM_HASH_BAD: 335545245,
      /** Making RSA key */
      TOM_RSA_MAKE: 335545246,
      /** Exporting @1 RSA key */
      TOM_RSA_EXPORT: 335545247,
      /** RSA-signing data */
      TOM_RSA_SIGN: 335545248,
      /** Verifying RSA-signed data */
      TOM_RSA_VERIFY: 335545249,
      /** Invalid key length @1, need 16 or 32 */
      TOM_CHACHA_KEY: 335545250,
      /** invalid replicator handle */
      BAD_REPL_HANDLE: 335545251,
      /** Transaction's base snapshot number does not exist */
      TRA_SNAPSHOT_DOES_NOT_EXIST: 335545252,
      /** Input parameter '@1' is not used in SQL query text */
      EDS_INPUT_PRM_NOT_USED: 335545253,
      /** Effective user is @1 */
      EFFECTIVE_USER: 335545254,
      /** Invalid time zone bind mode @1 */
      INVALID_TIME_ZONE_BIND: 335545255,
      /** Invalid decfloat bind mode @1 */
      INVALID_DECFLOAT_BIND: 335545256,
      /** Invalid hex text length @1, should be multiple of 2 */
      ODD_HEX_LEN: 335545257,
      /** Invalid hex digit @1 at position @2 */
      INVALID_HEX_DIGIT: 335545258,
      /** Error processing isc_dpb_set_bind clumplet "@1" */
      BIND_ERR: 335545259,
      /** The following statement failed: @1 */
      BIND_STATEMENT: 335545260,
      /** Can not convert @1 to @2 */
      BIND_CONVERT: 335545261,
      /** cannot update old BLOB */
      CANNOT_UPDATE_OLD_BLOB: 335545262,
      /** cannot read from new BLOB */
      CANNOT_READ_NEW_BLOB: 335545263,
      /** No permission for CREATE @1 operation */
      DYN_NO_CREATE_PRIV: 335545264,
      /** SUSPEND could not be used without RETURNS clause in PROCEDURE or EXECUTE BLOCK */
      SUSPEND_WITHOUT_RETURNS: 335545265,
      /** String truncated warning due to the following reason */
      TRUNCATE_WARN: 335545266,
      /** Monitoring data does not fit into the field */
      TRUNCATE_MONITOR: 335545267,
      /** Engine data does not fit into return value of system function */
      TRUNCATE_CONTEXT: 335545268,
      /** Multiple source records cannot match the same target during MERGE */
      MERGE_DUP_UPDATE: 335545269,
      /** RDB$PAGES written by non-system transaction, DB appears to be damaged */
      WRONG_PAGE: 335545270,
      /** Replication error */
      REPL_ERROR: 335545271,
      /** Reset of user session failed. Connection is shut down. */
      SES_RESET_FAILED: 335545272,
      /** File size is less than expected */
      BLOCK_SIZE: 335545273,
      /** Invalid key length @1, need >@2 */
      TOM_KEY_LENGTH: 335545274,
      /** Invalid information arguments */
      INF_INVALID_ARGS: 335545275,
      /** Empty or NULL parameter @1 is not accepted */
      SYSF_INVALID_NULL_EMPTY: 335545276,
      /** Undefined local table number @1 */
      BAD_LOCTAB_NUM: 335545277,
      /** Invalid text <@1> after quoted string */
      QUOTED_STR_BAD: 335545278,
      /** Missing terminating quote <@1> in the end of quoted string */
      QUOTED_STR_MISS: 335545279,
      /** @1: inconsistent shared memory type/version; found @2, expected @3 */
      WRONG_SHMEM_VER: 335545280,
      /** @1-bit engine can't open database already opened by @2-bit engine */
      WRONG_SHMEM_BITNESS: 335545281,
      /** Procedures cannot specify access type other than NATURAL in the plan */
      WRONG_PROC_PLAN: 335545282,
      /** Invalid RDB$BLOB_UTIL handle */
      INVALID_BLOB_UTIL_HANDLE: 335545283,
      /** Invalid temporary BLOB ID */
      BAD_TEMP_BLOB_ID: 335545284,
      /** ODS upgrade failed while adding new system %s */
      ODS_UPGRADE_ERR: 335545285,
      /** Wrong parallel workers value @1, valid range are from 1 to @2 */
      BAD_PAR_WORKERS: 335545286,
      /** Definition of index expression is not found for index @1 */
      IDX_EXPR_NOT_FOUND: 335545287,
      /** Definition of index condition is not found for index @1 */
      IDX_COND_NOT_FOUND: 335545288,
      /** Variable @1 is not initialized */
      UNINITIALIZED_VAR: 335545289,
      /** Parameter @1 does not exist */
      PARAM_NOT_EXIST: 335545290,
      /** Parameter @1 has no default value and was not specified or was specified with DEFAULT */
      PARAM_NO_DEFAULT_NOT_SPECIFIED: 335545291,
      /** Parameter @1 has multiple assignments */
      PARAM_MULTIPLE_ASSIGNMENTS: 335545292,
      /** Cannot recognize "@1" part of date format */
      INVALID_DATE_FORMAT: 335545293,
      /** Cannot find closing " for raw text in date format */
      INVALID_RAW_STRING_IN_DATE_FORMAT: 335545294,
      /** It is not possible to use this data type for date formatting */
      INVALID_DATA_TYPE_FOR_DATE_FORMAT: 335545295,
      /** Cannot use "@1" format with current date type */
      INCOMPATIBLE_DATE_FORMAT_WITH_CURRENT_DATE_TYPE: 335545296,
      /** Value for @1 pattern is out of range [@2, @3] */
      VALUE_FOR_PATTERN_IS_OUT_OF_RANGE: 335545297,
      /** @1 is not MONTH */
      MONTH_NAME_MISMATCH: 335545298,
      /** @1 is incorrect period for 12H, it should be A.M. or P.M. */
      INCORRECT_HOURS_PERIOD: 335545299,
      /** All data has been read, but format pattern wants more. Unfilled patterns: "@1" */
      DATA_FOR_FORMAT_IS_EXHAUSTED: 335545300,
      /** There is a trailing part of input string that does not fit into FORMAT: "@1" */
      TRAILING_PART_OF_STRING: 335545301,
      /** @1 can't be used without @2 */
      PATTERN_CANT_BE_USED_WITHOUT_OTHER_PATTERN: 335545302,
      /** @1 can't be used without @2 and vice versa */
      PATTERN_CANT_BE_USED_WITHOUT_OTHER_PATTERN_AND_VICE_VERSA: 335545303,
      /** @1 incompatible with @2 */
      INCOMPATIBLE_FORMAT_PATTERNS: 335545304,
      /** Can use only one of these patterns @1 */
      ONLY_ONE_PATTERN_CAN_BE_USED: 335545305,
      /** Cannot use the same pattern twice: @1 */
      CAN_NOT_USE_SAME_PATTERN_TWICE: 335545306,
      /** Invalid GEN_UUID version (@1). Must be 4 or 7 */
      SYSF_INVALID_GEN_UUID_VERSION: 335545307,
      /** Unable to run sweep */
      SWEEP_UNABLE_TO_RUN: 335545308,
      /** Another instance of sweep is already running */
      SWEEP_CONCURRENT_INSTANCE: 335545309,
      /** Database in read only state */
      SWEEP_READ_ONLY: 335545310,
      /** Attachment has no cleanup flag set */
      SWEEP_ATTACH_NO_CLEANUP: 335545311,
      /** Invalid time zone region or displacement: @1 */
      INVALID_TIMEZONE_REGION_OR_DISPLACEMENT: 335545312,
      /** Arguments for range-based FOR must be exact numeric types */
      ARGMUSTBE_EXACT_RANGE_FOR: 335545313,
      /** Range-based FOR BY argument must be positive */
      RANGE_FOR_BY_SHOULD_BE_POSITIVE: 335545314,
      /** Cannot find value in input string for "@1" pattern */
      MISSING_VALUE_FOR_FORMAT_PATTERN: 335545315,
      /** Invalid name: @1 */
      INVALID_NAME: 335545316,
      /** Invalid list of unqualified names: @1 */
      INVALID_UNQUALIFIED_NAME_LIST: 335545317,
      /** User attachments are not allowed for the database being restored */
      NO_USER_ATT_WHILE_RESTORE: 335545318,
      /** Argument STEP must be different than zero for function @1 */
      GENSEQ_STEPMUSTBE_NONZERO: 335545319,
      /** Arguments for @1 function must be exact numeric types */
      ARGMUSTBE_EXACT_FUNCTION: 335545320,
      /** Argument for @1 must be in the range [0, 1] */
      SYSF_ARGMUSTBE_RANGE_INC0_1: 335545321,
      /** Argument for @1 function must be numeric types */
      ARGMUSTBE_NUMERIC_FUNCTION: 335545322,
      /** The PERCENTILE_DISC and PERENTILE_CONT functions support only one sort item in WITHIN GROUP */
      PERCETILE_ONLY_ONE_SORT_ITEM: 335545323,
      /** Argument for @1 function must be constant within each group */
      ARGMUSTBE_CONST_WITHIN_GROUP: 335545324,
      /** UPDATE will overwrite changes made by the trigger or by the another UPDATE in the same cursor */
      UPDATE_OVERWRITE: 335545325,
      /** Plugin @1 can not be loaded - name should not contain directory separator and path component */
      PMAN_PLUGIN_DIRNAME: 335545326,
      /** The constant @1 is private */
      PRIVATE_CONSTANT: 335545327,
      /** Use an alias to resolve the conflict */
      PACKAGE_ALIAS_HELP: 335545328,
      /** Error while parsing BLR value of the constant @1 */
      BAD_CONSTANT_BLR: 335545329,
      /** Error while reading type of the constant with name @1 */
      BAD_CONSTANT_DESC: 335545330,
      /** Constant @1 cannot be found */
      BAD_CONSTANT_NAME: 335545331,
      /** @1 is not supported to be a constant type */
      BAD_CONSTANT_TYPE: 335545332,
      /** The constant @1 is not defined */
      NOT_DEFINED_CONSTANT: 335545333,
      /** CONSTANT @1 */
      CONST_NAME: 335545334,
      /** Table @1 is private to package @2 */
      PRIVATE_TABLE: 335545335,
      /** Invalid position to read/write in a temporary file (position: @1, size: @2) */
      TEMP_SPACE_INVALID_POS: 335545336,
      /** Aggregate function @1 cannot be used in non-aggregate context */
      DSQL_AGG_NON_AGG_CONTEXT: 335545337,
      /** Aggregate function input parameters may be referenced only in ON ACCUMULATE DO */
      DSQL_AGG_PARAM_NOT_ACCUM: 335545338,
      /** EXIT is not allowed in ON GROUP DO section of aggregate function */
      DSQL_AGG_EXIT_GROUP: 335545339,
      /** RETURN is not allowed in ON START DO, ON ACCUMULATE DO or ON FINISH DO sections of aggregate function; use EXIT instead */
      DSQL_AGG_RETURN: 335545340,
      /** Number of arguments of hypothetical-set aggregate function @1 must match number of sort items in WITHIN GROUP clause */
      HYPFUN_ARGS_NON_EQUAL_SORT_ITEM: 335545341,
      /** Statement format outdated, need to be reprepared */
      OLD_FORMAT: 335545342,
      /** Running under user savepoint @1, DDL prohibited */
      USER_SAVEPOINT: 335545343,
      /** Tablespace file "@1" already exists */
      TS_FILE_EXISTS: 335545344,
      /** TABLESPACE @1 */
      TABLESPACE_NAME: 335545345,
      /** Tablespace file "@1" does not exist */
      TS_FILE_NOT_EXISTS: 335545346,
      /** Tablespace file "@1" is already used by tablespace @2 */
      TS_FILE_DUP: 335545347,
      /** data base file name (@1) already given */
      GFIX_DB_NAME: 335740929,
      /** invalid switch @1 */
      GFIX_INVALID_SW: 335740930,
      /** incompatible switch combination */
      GFIX_INCMP_SW: 335740932,
      /** replay log pathname required */
      GFIX_REPLAY_REQ: 335740933,
      /** number of page buffers for cache required */
      GFIX_PGBUF_REQ: 335740934,
      /** numeric value required */
      GFIX_VAL_REQ: 335740935,
      /** positive numeric value required */
      GFIX_PVAL_REQ: 335740936,
      /** number of transactions per sweep required */
      GFIX_TRN_REQ: 335740937,
      /** "full" or "reserve" required */
      GFIX_FULL_REQ: 335740940,
      /** user name required */
      GFIX_USRNAME_REQ: 335740941,
      /** password required */
      GFIX_PASS_REQ: 335740942,
      /** subsystem name */
      GFIX_SUBS_NAME: 335740943,
      /** "wal" required */
      GFIX_WAL_REQ: 335740944,
      /** number of seconds required */
      GFIX_SEC_REQ: 335740945,
      /** numeric value between 0 and 32767 inclusive required */
      GFIX_NVAL_REQ: 335740946,
      /** must specify type of shutdown */
      GFIX_TYPE_SHUT: 335740947,
      /** please retry, specifying an option */
      GFIX_RETRY: 335740948,
      /** please retry, giving a database name */
      GFIX_RETRY_DB: 335740951,
      /** internal block exceeds maximum size */
      GFIX_EXCEED_MAX: 335740991,
      /** corrupt pool */
      GFIX_CORRUPT_POOL: 335740992,
      /** virtual memory exhausted */
      GFIX_MEM_EXHAUSTED: 335740993,
      /** bad pool id */
      GFIX_BAD_POOL: 335740994,
      /** Transaction state @1 not in valid range. */
      GFIX_TRN_NOT_VALID: 335740995,
      /** unexpected end of input */
      GFIX_UNEXP_EOI: 335741012,
      /** failed to reconnect to a transaction in database @1 */
      GFIX_RECON_FAIL: 335741018,
      /** Transaction description item unknown */
      GFIX_TRN_UNKNOWN: 335741036,
      /** "read_only" or "read_write" required */
      GFIX_MODE_REQ: 335741038,
      /** positive or zero numeric value required */
      GFIX_PZVAL_REQ: 335741042,
      /** Cannot SELECT RDB$DB_KEY from a stored procedure. */
      DSQL_DBKEY_FROM_NON_TABLE: 336003074,
      /** Precision 10 to 18 changed from DOUBLE PRECISION in SQL dialect 1 to 64-bit scaled integer in SQL dialect 3 */
      DSQL_TRANSITIONAL_NUMERIC: 336003075,
      /** Use of @1 expression that returns different results in dialect 1 and dialect 3 */
      DSQL_DIALECT_WARNING_EXPR: 336003076,
      /** Database SQL dialect @1 does not support reference to @2 datatype */
      SQL_DB_DIALECT_DTYPE_UNSUPPORT: 336003077,
      /** DB dialect @1 and client dialect @2 conflict with respect to numeric precision @3. */
      SQL_DIALECT_CONFLICT_NUM: 336003079,
      /** WARNING: Numeric literal @1 is interpreted as a floating-point */
      DSQL_WARNING_NUMBER_AMBIGUOUS: 336003080,
      /** value in SQL dialect 1, but as an exact numeric value in SQL dialect 3. */
      DSQL_WARNING_NUMBER_AMBIGUOUS1: 336003081,
      /** WARNING: NUMERIC and DECIMAL fields with precision 10 or greater are stored */
      DSQL_WARN_PRECISION_AMBIGUOUS: 336003082,
      /** as approximate floating-point values in SQL dialect 1, but as 64-bit */
      DSQL_WARN_PRECISION_AMBIGUOUS1: 336003083,
      /** integers in SQL dialect 3. */
      DSQL_WARN_PRECISION_AMBIGUOUS2: 336003084,
      /** Ambiguous field name between @1 and @2 */
      DSQL_AMBIGUOUS_FIELD_NAME: 336003085,
      /** External function should have return position between 1 and @1 */
      DSQL_UDF_RETURN_POS_ERR: 336003086,
      /** Label @1 @2 in the current scope */
      DSQL_INVALID_LABEL: 336003087,
      /** Datatypes @1are not comparable in expression @2 */
      DSQL_DATATYPES_NOT_COMPARABLE: 336003088,
      /** Empty cursor name is not allowed */
      DSQL_CURSOR_INVALID: 336003089,
      /** Statement already has a cursor @1 assigned */
      DSQL_CURSOR_REDEFINED: 336003090,
      /** Cursor @1 is not found in the current context */
      DSQL_CURSOR_NOT_FOUND: 336003091,
      /** Cursor @1 already exists in the current context */
      DSQL_CURSOR_EXISTS: 336003092,
      /** Relation @1 is ambiguous in cursor @2 */
      DSQL_CURSOR_REL_AMBIGUOUS: 336003093,
      /** Relation @1 is not found in cursor @2 */
      DSQL_CURSOR_REL_NOT_FOUND: 336003094,
      /** Cursor is not open */
      DSQL_CURSOR_NOT_OPEN: 336003095,
      /** Data type @1 is not supported for EXTERNAL TABLES. Relation @2, field @3 */
      DSQL_TYPE_NOT_SUPP_EXT_TAB: 336003096,
      /** Feature not supported on ODS version older than @1.@2 */
      DSQL_FEATURE_NOT_SUPPORTED_ODS: 336003097,
      /** Primary key required on table @1 */
      PRIMARY_KEY_REQUIRED: 336003098,
      /** UPDATE OR INSERT field list does not match primary key of table @1 */
      UPD_INS_DOESNT_MATCH_PK: 336003099,
      /** UPDATE OR INSERT field list does not match MATCHING clause */
      UPD_INS_DOESNT_MATCH_MATCHING: 336003100,
      /** UPDATE OR INSERT without MATCHING could not be used with views based on more than one table */
      UPD_INS_WITH_COMPLEX_VIEW: 336003101,
      /** Incompatible trigger type */
      DSQL_INCOMPATIBLE_TRIGGER_TYPE: 336003102,
      /** Database trigger type can't be changed */
      DSQL_DB_TRIGGER_TYPE_CANT_CHANGE: 336003103,
      /** To be used with RDB$RECORD_VERSION, @1 must be a table or a view of single table */
      DSQL_RECORD_VERSION_TABLE: 336003104,
      /** SQLDA version expected between @1 and @2, found @3 */
      DSQL_INVALID_SQLDA_VERSION: 336003105,
      /** at SQLVAR index @1 */
      DSQL_SQLVAR_INDEX: 336003106,
      /** empty pointer to NULL indicator variable */
      DSQL_NO_SQLIND: 336003107,
      /** empty pointer to data */
      DSQL_NO_SQLDATA: 336003108,
      /** No SQLDA for input values provided */
      DSQL_NO_INPUT_SQLDA: 336003109,
      /** No SQLDA for output values provided */
      DSQL_NO_OUTPUT_SQLDA: 336003110,
      /** Wrong number of parameters (expected @1, got @2) */
      DSQL_WRONG_PARAM_NUM: 336003111,
      /** Invalid DROP SQL SECURITY clause */
      DSQL_INVALID_DROP_SS_CLAUSE: 336003112,
      /** UPDATE OR INSERT value for field @1, part of the implicit or explicit MATCHING clause, cannot be DEFAULT */
      UPD_INS_CANNOT_DEFAULT: 336003113,
      /** LOCAL TEMPORARY TABLE @1 cannot be referenced in @2 */
      DSQL_LTT_INVALID_REFERENCE: 336003114,
      /** USING statement must contain at least one clause */
      DSQL_USING_STATEMENT_MUST_CONTAIN_CLAUSE: 336003115,
      /** Named and positional parameters cannot be mixed */
      DSQL_MIXED_NAMED_POSITIONAL_PARAMS: 336003116,
      /** Cannot determine the data type of parameter @1 */
      DSQL_PARAM_DATATYPE_UNKNOWN: 336003117,
      /** Named parameter @1 cannot be used more than once as CALL output argument or also as input */
      DSQL_NAMED_PARAM_OUTPUT_CONFLICT: 336003118,
      /** BLOB Filter @1 not found */
      DYN_FILTER_NOT_FOUND: 336068645,
      /** Function @1 not found */
      DYN_FUNC_NOT_FOUND: 336068649,
      /** Index not found */
      DYN_INDEX_NOT_FOUND: 336068656,
      /** View @1 not found */
      DYN_VIEW_NOT_FOUND: 336068662,
      /** Domain not found */
      DYN_DOMAIN_NOT_FOUND: 336068697,
      /** Triggers created automatically cannot be modified */
      DYN_CANT_MODIFY_AUTO_TRIG: 336068717,
      /** Table @1 already exists */
      DYN_DUP_TABLE: 336068740,
      /** Procedure @1 not found */
      DYN_PROC_NOT_FOUND: 336068748,
      /** Exception not found */
      DYN_EXCEPTION_NOT_FOUND: 336068752,
      /** Parameter @1 in procedure @2 not found */
      DYN_PROC_PARAM_NOT_FOUND: 336068754,
      /** Trigger @1 not found */
      DYN_TRIG_NOT_FOUND: 336068755,
      /** Character set @1 not found */
      DYN_CHARSET_NOT_FOUND: 336068759,
      /** Collation @1 not found */
      DYN_COLLATION_NOT_FOUND: 336068760,
      /** Role @1 not found */
      DYN_ROLE_NOT_FOUND: 336068763,
      /** Name longer than database column size */
      DYN_NAME_LONGER: 336068767,
      /** column @1 does not exist in table/view @2 */
      DYN_COLUMN_DOES_NOT_EXIST: 336068784,
      /** SQL role @1 does not exist */
      DYN_ROLE_DOES_NOT_EXIST: 336068796,
      /** user @1 has no grant admin option on SQL role @2 */
      DYN_NO_GRANT_ADMIN_OPT: 336068797,
      /** user @1 is not a member of SQL role @2 */
      DYN_USER_NOT_ROLE_MEMBER: 336068798,
      /** @1 is not the owner of SQL role @2 */
      DYN_DELETE_ROLE_FAILED: 336068799,
      /** @1 is a SQL role and not a user */
      DYN_GRANT_ROLE_TO_USER: 336068800,
      /** user name @1 could not be used for SQL role */
      DYN_INV_SQL_ROLE_NAME: 336068801,
      /** SQL role @1 already exists */
      DYN_DUP_SQL_ROLE: 336068802,
      /** keyword @1 can not be used as a SQL role name */
      DYN_KYWD_SPEC_FOR_ROLE: 336068803,
      /** SQL roles are not supported in on older versions of the database. A backup and restore of the database is required. */
      DYN_ROLES_NOT_SUPPORTED: 336068804,
      /** Cannot rename domain @1 to @2. A domain with that name already exists. */
      DYN_DOMAIN_NAME_EXISTS: 336068812,
      /** Cannot rename column @1 to @2. A column with that name already exists in table @3. */
      DYN_FIELD_NAME_EXISTS: 336068813,
      /** Column @1 from table @2 is referenced in @3 */
      DYN_DEPENDENCY_EXISTS: 336068814,
      /** Cannot change datatype for column @1. Changing datatype is not supported for BLOB or ARRAY columns. */
      DYN_DTYPE_INVALID: 336068815,
      /** New size specified for column @1 must be at least @2 characters. */
      DYN_CHAR_FLD_TOO_SMALL: 336068816,
      /** Cannot change datatype for @1. Conversion from base type @2 to @3 is not supported. */
      DYN_INVALID_DTYPE_CONVERSION: 336068817,
      /** Cannot change datatype for column @1 from a character type to a non-character type. */
      DYN_DTYPE_CONV_INVALID: 336068818,
      /** Zero length identifiers are not allowed */
      DYN_ZERO_LEN_ID: 336068820,
      /** Sequence @1 not found */
      DYN_GEN_NOT_FOUND: 336068822,
      /** Maximum number of collations per character set exceeded */
      MAX_COLL_PER_CHARSET: 336068829,
      /** Invalid collation attributes */
      INVALID_COLL_ATTR: 336068830,
      /** @1 cannot reference @2 */
      DYN_WRONG_GTT_SCOPE: 336068840,
      /** Collation @1 is used in table @2 (field name @3) and cannot be dropped */
      DYN_COLL_USED_TABLE: 336068843,
      /** Collation @1 is used in domain @2 and cannot be dropped */
      DYN_COLL_USED_DOMAIN: 336068844,
      /** Cannot delete system collation */
      DYN_CANNOT_DEL_SYSCOLL: 336068845,
      /** Cannot delete default collation of CHARACTER SET @1 */
      DYN_CANNOT_DEL_DEF_COLL: 336068846,
      /** Table @1 not found */
      DYN_TABLE_NOT_FOUND: 336068849,
      /** Collation @1 is used in procedure @2 (parameter name @3) and cannot be dropped */
      DYN_COLL_USED_PROCEDURE: 336068851,
      /** New scale specified for column @1 must be at most @2. */
      DYN_SCALE_TOO_BIG: 336068852,
      /** New precision specified for column @1 must be at least @2. */
      DYN_PRECISION_TOO_SMALL: 336068853,
      /** Warning: @1 on @2 is not granted to @3. */
      DYN_MISS_PRIV_WARNING: 336068855,
      /** Feature '@1' is not supported in ODS @2.@3 */
      DYN_ODS_NOT_SUPP_FEATURE: 336068856,
      /** Cannot add or remove COMPUTED from column @1 */
      DYN_CANNOT_ADDREM_COMPUTED: 336068857,
      /** Password should not be empty string */
      DYN_NO_EMPTY_PW: 336068858,
      /** Index @1 already exists */
      DYN_DUP_INDEX: 336068859,
      /** Package @1 not found */
      DYN_PACKAGE_NOT_FOUND: 336068864,
      /** Schema @1 not found */
      DYN_SCHEMA_NOT_FOUND: 336068865,
      /** Cannot ALTER or DROP system procedure @1 */
      DYN_CANNOT_MOD_SYSPROC: 336068866,
      /** Cannot ALTER or DROP system trigger @1 */
      DYN_CANNOT_MOD_SYSTRIG: 336068867,
      /** Cannot ALTER or DROP system function @1 */
      DYN_CANNOT_MOD_SYSFUNC: 336068868,
      /** Invalid DDL statement for procedure @1 */
      DYN_INVALID_DDL_PROC: 336068869,
      /** Invalid DDL statement for trigger @1 */
      DYN_INVALID_DDL_TRIG: 336068870,
      /** Function @1 has not been defined on the package body @2 */
      DYN_FUNCNOTDEF_PACKAGE: 336068871,
      /** Procedure @1 has not been defined on the package body @2 */
      DYN_PROCNOTDEF_PACKAGE: 336068872,
      /** Function @1 has a signature mismatch on package body @2 */
      DYN_FUNCSIGNAT_PACKAGE: 336068873,
      /** Procedure @1 has a signature mismatch on package body @2 */
      DYN_PROCSIGNAT_PACKAGE: 336068874,
      /** Default values for parameters are not allowed in the definition of a previously declared packaged procedure @1.@2 */
      DYN_DEFVALDECL_PACKAGE_PROC: 336068875,
      /** Package body @1 already exists */
      DYN_PACKAGE_BODY_EXISTS: 336068877,
      /** Invalid DDL statement for function @1 */
      DYN_INVALID_DDL_FUNC: 336068878,
      /** Cannot alter new style function @1 with ALTER EXTERNAL FUNCTION. Use ALTER FUNCTION instead. */
      DYN_NEWFC_OLDSYNTAX: 336068879,
      /** Parameter @1 in function @2 not found */
      DYN_FUNC_PARAM_NOT_FOUND: 336068886,
      /** Parameter @1 of routine @2 not found */
      DYN_ROUTINE_PARAM_NOT_FOUND: 336068887,
      /** Parameter @1 of routine @2 is ambiguous (found in both procedures and functions). Use a specifier keyword. */
      DYN_ROUTINE_PARAM_AMBIGUOUS: 336068888,
      /** Collation @1 is used in function @2 (parameter name @3) and cannot be dropped */
      DYN_COLL_USED_FUNCTION: 336068889,
      /** Domain @1 is used in function @2 (parameter name @3) and cannot be dropped */
      DYN_DOMAIN_USED_FUNCTION: 336068890,
      /** ALTER USER requires at least one clause to be specified */
      DYN_ALTER_USER_NO_CLAUSE: 336068891,
      /** Duplicate @1 @2 */
      DYN_DUPLICATE_PACKAGE_ITEM: 336068894,
      /** System @1 @2 cannot be modified */
      DYN_CANT_MODIFY_SYSOBJ: 336068895,
      /** INCREMENT BY 0 is an illegal option for sequence @1 */
      DYN_CANT_USE_ZERO_INCREMENT: 336068896,
      /** Can't use @1 in FOREIGN KEY constraint */
      DYN_CANT_USE_IN_FOREIGNKEY: 336068897,
      /** Default values for parameters are not allowed in the definition of a previously declared packaged function @1.@2 */
      DYN_DEFVALDECL_PACKAGE_FUNC: 336068898,
      /** role @1 can not be granted to role @2 */
      DYN_CYCLIC_ROLE: 336068900,
      /** INCREMENT BY 0 is an illegal option for identity column @1 of table @2 */
      DYN_CANT_USE_ZERO_INC_IDENT: 336068904,
      /** no @1 privilege with grant option on DDL @2 */
      DYN_NO_DDL_GRANT_OPT_PRIV: 336068907,
      /** no @1 privilege with grant option on object @2 */
      DYN_NO_GRANT_OPT_PRIV: 336068908,
      /** Function @1 does not exist */
      DYN_FUNC_NOT_EXIST: 336068909,
      /** Procedure @1 does not exist */
      DYN_PROC_NOT_EXIST: 336068910,
      /** Package @1 does not exist */
      DYN_PACK_NOT_EXIST: 336068911,
      /** Trigger @1 does not exist */
      DYN_TRIG_NOT_EXIST: 336068912,
      /** View @1 does not exist */
      DYN_VIEW_NOT_EXIST: 336068913,
      /** Table @1 does not exist */
      DYN_REL_NOT_EXIST: 336068914,
      /** Exception @1 does not exist */
      DYN_EXC_NOT_EXIST: 336068915,
      /** Generator/Sequence @1 does not exist */
      DYN_GEN_NOT_EXIST: 336068916,
      /** Field @1 of table @2 does not exist */
      DYN_FLD_NOT_EXIST: 336068917,
      /** Index schema (@1) must match table schema (@2) */
      DYN_INDEX_SCHEMA_MUST_MATCH_TABLE: 336068922,
      /** Trigger schema (@1) must match table schema (@2) */
      DYN_TRIG_SCHEMA_MUST_MATCH_TABLE: 336068923,
      /** Cannot ALTER or DROP SYSTEM schema */
      DYN_CANNOT_MOD_SYSTEM_SCHEMA: 336068925,
      /** Cannot DROP schema @1 because it has objects */
      DYN_CANNOT_DROP_NON_EMPTYSCHEMA: 336068926,
      /** Cannot CREATE/ALTER/DROP @1 in SYSTEM schema */
      DYN_CANNOT_MOD_OBJ_SYS_SCHEMA: 336068927,
      /** Schema name @1 is reserved and cannot be created */
      DYN_CANNOT_CREATE_RESERVED_SCHEMA: 336068928,
      /** Cannot infer schema name as there is no valid schema in the search path */
      DYN_CANNOT_INFER_SCHEMA: 336068929,
      /** Column @1 already exists in table @2 */
      DYN_COLUMN_NAME_EXISTS: 336068931,
      /** Function @1 cannot change between aggregate and non-aggregate */
      DYN_FUNCTION_MISMATCH: 336068935,
      /** Tablespace @1 not found */
      DYN_TS_NOT_FOUND: 336068940,
      /** Cannot set tablespace for @1 */
      DYN_CANT_SET_TS_TABLE: 336068941,
      /** Cannot set tablespace for temporary index @1 */
      DYN_CANT_SET_TS_INDEX: 336068942,
      /** Tablespace @1 already exists */
      DYN_DUP_TABLESPACE: 336068943,
      /** Cannot ALTER or DROP system tablespace @1 */
      DYN_CANNOT_MOD_SYS_TS: 336068944,
      /** found unknown switch */
      GBAK_UNKNOWN_SWITCH: 336330753,
      /** page size parameter missing */
      GBAK_PAGE_SIZE_MISSING: 336330754,
      /** Page size specified (@1) greater than limit (32768 bytes) */
      GBAK_PAGE_SIZE_TOOBIG: 336330755,
      /** redirect location for output is not specified */
      GBAK_REDIR_OUPUT_MISSING: 336330756,
      /** conflicting switches for backup/restore */
      GBAK_SWITCHES_CONFLICT: 336330757,
      /** device type @1 not known */
      GBAK_UNKNOWN_DEVICE: 336330758,
      /** protection is not there yet */
      GBAK_NO_PROTECTION: 336330759,
      /** page size is allowed only on restore or create */
      GBAK_PAGE_SIZE_NOT_ALLOWED: 336330760,
      /** multiple sources or destinations specified */
      GBAK_MULTI_SOURCE_DEST: 336330761,
      /** requires both input and output filenames */
      GBAK_FILENAME_MISSING: 336330762,
      /** input and output have the same name. Disallowed. */
      GBAK_DUP_INOUT_NAMES: 336330763,
      /** expected page size, encountered "@1" */
      GBAK_INV_PAGE_SIZE: 336330764,
      /** REPLACE specified, but the first file @1 is a database */
      GBAK_DB_SPECIFIED: 336330765,
      /** database @1 already exists. To replace it, use the -REP switch */
      GBAK_DB_EXISTS: 336330766,
      /** device type not specified */
      GBAK_UNK_DEVICE: 336330767,
      /** gds_$blob_info failed */
      GBAK_BLOB_INFO_FAILED: 336330772,
      /** do not understand BLOB INFO item @1 */
      GBAK_UNK_BLOB_ITEM: 336330773,
      /** gds_$get_segment failed */
      GBAK_GET_SEG_FAILED: 336330774,
      /** gds_$close_blob failed */
      GBAK_CLOSE_BLOB_FAILED: 336330775,
      /** gds_$open_blob failed */
      GBAK_OPEN_BLOB_FAILED: 336330776,
      /** Failed in put_blr_gen_id */
      GBAK_PUT_BLR_GEN_ID_FAILED: 336330777,
      /** data type @1 not understood */
      GBAK_UNK_TYPE: 336330778,
      /** gds_$compile_request failed */
      GBAK_COMP_REQ_FAILED: 336330779,
      /** gds_$start_request failed */
      GBAK_START_REQ_FAILED: 336330780,
      /** gds_$receive failed */
      GBAK_REC_FAILED: 336330781,
      /** gds_$release_request failed */
      GBAK_REL_REQ_FAILED: 336330782,
      /** gds_$database_info failed */
      GBAK_DB_INFO_FAILED: 336330783,
      /** Expected database description record */
      GBAK_NO_DB_DESC: 336330784,
      /** failed to create database @1 */
      GBAK_DB_CREATE_FAILED: 336330785,
      /** RESTORE: decompression length error */
      GBAK_DECOMP_LEN_ERROR: 336330786,
      /** cannot find table @1 */
      GBAK_TBL_MISSING: 336330787,
      /** Cannot find column for BLOB */
      GBAK_BLOB_COL_MISSING: 336330788,
      /** gds_$create_blob failed */
      GBAK_CREATE_BLOB_FAILED: 336330789,
      /** gds_$put_segment failed */
      GBAK_PUT_SEG_FAILED: 336330790,
      /** expected record length */
      GBAK_REC_LEN_EXP: 336330791,
      /** wrong length record, expected @1 encountered @2 */
      GBAK_INV_REC_LEN: 336330792,
      /** expected data attribute */
      GBAK_EXP_DATA_TYPE: 336330793,
      /** Failed in store_blr_gen_id */
      GBAK_GEN_ID_FAILED: 336330794,
      /** do not recognize record type @1 */
      GBAK_UNK_REC_TYPE: 336330795,
      /** Expected backup version 1..10. Found @1 */
      GBAK_INV_BKUP_VER: 336330796,
      /** expected backup description record */
      GBAK_MISSING_BKUP_DESC: 336330797,
      /** string truncated */
      GBAK_STRING_TRUNC: 336330798,
      /** warning -- record could not be restored */
      GBAK_CANT_REST_RECORD: 336330799,
      /** gds_$send failed */
      GBAK_SEND_FAILED: 336330800,
      /** no table name for data */
      GBAK_NO_TBL_NAME: 336330801,
      /** unexpected end of file on backup file */
      GBAK_UNEXP_EOF: 336330802,
      /** database format @1 is too old to restore to */
      GBAK_DB_FORMAT_TOO_OLD: 336330803,
      /** array dimension for column @1 is invalid */
      GBAK_INV_ARRAY_DIM: 336330804,
      /** Expected XDR record length */
      GBAK_XDR_LEN_EXPECTED: 336330807,
      /** cannot open backup file @1 */
      GBAK_OPEN_BKUP_ERROR: 336330817,
      /** cannot open status and error output file @1 */
      GBAK_OPEN_ERROR: 336330818,
      /** blocking factor parameter missing */
      GBAK_MISSING_BLOCK_FAC: 336330934,
      /** expected blocking factor, encountered "@1" */
      GBAK_INV_BLOCK_FAC: 336330935,
      /** a blocking factor may not be used in conjunction with device CT */
      GBAK_BLOCK_FAC_SPECIFIED: 336330936,
      /** user name parameter missing */
      GBAK_MISSING_USERNAME: 336330940,
      /** password parameter missing */
      GBAK_MISSING_PASSWORD: 336330941,
      /** missing parameter for the number of bytes to be skipped */
      GBAK_MISSING_SKIPPED_BYTES: 336330952,
      /** expected number of bytes to be skipped, encountered "@1" */
      GBAK_INV_SKIPPED_BYTES: 336330953,
      /** character set */
      GBAK_ERR_RESTORE_CHARSET: 336330965,
      /** collation */
      GBAK_ERR_RESTORE_COLLATION: 336330967,
      /** Unexpected I/O error while reading from backup file */
      GBAK_READ_ERROR: 336330972,
      /** Unexpected I/O error while writing to backup file */
      GBAK_WRITE_ERROR: 336330973,
      /** could not drop database @1 (no privilege or database might be in use) */
      GBAK_DB_IN_USE: 336330985,
      /** System memory exhausted */
      GBAK_SYSMEMEX: 336330990,
      /** SQL role */
      GBAK_RESTORE_ROLE_FAILED: 336331002,
      /** SQL role parameter missing */
      GBAK_ROLE_OP_MISSING: 336331005,
      /** page buffers parameter missing */
      GBAK_PAGE_BUFFERS_MISSING: 336331010,
      /** expected page buffers, encountered "@1" */
      GBAK_PAGE_BUFFERS_WRONG_PARAM: 336331011,
      /** page buffers is allowed only on restore or create */
      GBAK_PAGE_BUFFERS_RESTORE: 336331012,
      /** size specification either missing or incorrect for file @1 */
      GBAK_INV_SIZE: 336331014,
      /** file @1 out of sequence */
      GBAK_FILE_OUTOF_SEQUENCE: 336331015,
      /** can't join -- one of the files missing */
      GBAK_JOIN_FILE_MISSING: 336331016,
      /** standard input is not supported when using join operation */
      GBAK_STDIN_NOT_SUPPTD: 336331017,
      /** standard output is not supported when using split operation or in verbose mode */
      GBAK_STDOUT_NOT_SUPPTD: 336331018,
      /** backup file @1 might be corrupt */
      GBAK_BKUP_CORRUPT: 336331019,
      /** database file specification missing */
      GBAK_UNK_DB_FILE_SPEC: 336331020,
      /** can't write a header record to file @1 */
      GBAK_HDR_WRITE_FAILED: 336331021,
      /** free disk space exhausted */
      GBAK_DISK_SPACE_EX: 336331022,
      /** file size given (@1) is less than minimum allowed (@2) */
      GBAK_SIZE_LT_MIN: 336331023,
      /** service name parameter missing */
      GBAK_SVC_NAME_MISSING: 336331025,
      /** Cannot restore over current database, must be SYSDBA or owner of the existing database. */
      GBAK_NOT_OWNR: 336331026,
      /** "read_only" or "read_write" required */
      GBAK_MODE_REQ: 336331031,
      /** just data ignore all constraints etc. */
      GBAK_JUST_DATA: 336331033,
      /** restoring data only ignoring foreign key, unique, not null & other constraints */
      GBAK_DATA_ONLY: 336331034,
      /** verbose interval value parameter missing */
      GBAK_MISSING_INTERVAL: 336331078,
      /** verbose interval value cannot be smaller than @1 */
      GBAK_WRONG_INTERVAL: 336331079,
      /** verify (verbose) and verbint options are mutually exclusive */
      GBAK_VERIFY_VERBINT: 336331081,
      /** option -@1 is allowed only on restore or create */
      GBAK_OPTION_ONLY_RESTORE: 336331082,
      /** option -@1 is allowed only on backup */
      GBAK_OPTION_ONLY_BACKUP: 336331083,
      /** options -@1 and -@2 are mutually exclusive */
      GBAK_OPTION_CONFLICT: 336331084,
      /** parameter for option -@1 was already specified with value "@2" */
      GBAK_PARAM_CONFLICT: 336331085,
      /** option -@1 was already specified */
      GBAK_OPTION_REPEATED: 336331086,
      /** dependency depth greater than @1 for view @2 */
      GBAK_MAX_DBKEY_RECURSION: 336331091,
      /** value greater than @1 when calculating length of rdb$db_key for view @2 */
      GBAK_MAX_DBKEY_LENGTH: 336331092,
      /** Invalid metadata detected. Use -FIX_FSS_METADATA option. */
      GBAK_INVALID_METADATA: 336331093,
      /** Invalid data detected. Use -FIX_FSS_DATA option. */
      GBAK_INVALID_DATA: 336331094,
      /** Expected backup version @2..@3. Found @1 */
      GBAK_INV_BKUP_VER2: 336331096,
      /** database format @1 is too old to backup */
      GBAK_DB_FORMAT_TOO_OLD2: 336331100,
      /** writing constants */
      GBAK_WRITING_CONSTANTS: 336331175,
      /** writing constant %s */
      GBAK_WRITING_CONSTANT: 336331176,
      /** constant (in RDB$CONSTANTS) */
      GBAK_CONSTANT: 336331177,
      /** restoring constant %s */
      GBAK_RESTORING_CONSTANT: 336331178,
      /** invalid column @1 in table @2: @3 */
      GBAK_INV_COLUMN: 336331180,
      /** invalid record length for table @1 */
      GBAK_INV_RECORD_LENGTH: 336331181,
      /** FAST_PATH requires the -service option */
      GBAK_FAST_PATH_NEEDS_SERVICE: 336331182,
      /** cannot obtain transaction snapshot number for FAST_PATH backup */
      GBAK_FAST_PATH_NO_SNAPSHOT: 336331184,
      /** ODS versions before ODS@1 are not supported */
      DSQL_TOO_OLD_ODS: 336397205,
      /** Table @1 does not exist */
      DSQL_TABLE_NOT_FOUND: 336397206,
      /** View @1 does not exist */
      DSQL_VIEW_NOT_FOUND: 336397207,
      /** At line @1, column @2 */
      DSQL_LINE_COL_ERROR: 336397208,
      /** At unknown line and column */
      DSQL_UNKNOWN_POS: 336397209,
      /** Column @1 cannot be repeated in @2 statement */
      DSQL_NO_DUP_NAME: 336397210,
      /** Too many values (more than @1) in member list to match against */
      DSQL_TOO_MANY_VALUES: 336397211,
      /** Array and BLOB data types not allowed in computed field */
      DSQL_NO_ARRAY_COMPUTED: 336397212,
      /** Implicit domain name @1 not allowed in user created domain */
      DSQL_IMPLICIT_DOMAIN_NAME: 336397213,
      /** scalar operator used on field @1 which is not an array */
      DSQL_ONLY_CAN_SUBSCRIPT_ARRAY: 336397214,
      /** cannot sort on more than 255 items */
      DSQL_MAX_SORT_ITEMS: 336397215,
      /** cannot group on more than 255 items */
      DSQL_MAX_GROUP_ITEMS: 336397216,
      /** Cannot include the same field (@1.@2) twice in the ORDER BY clause with conflicting sorting options */
      DSQL_CONFLICTING_SORT_FIELD: 336397217,
      /** column list from derived table @1 has more columns than the number of items in its SELECT statement */
      DSQL_DERIVED_TABLE_MORE_COLUMNS: 336397218,
      /** column list from derived table @1 has less columns than the number of items in its SELECT statement */
      DSQL_DERIVED_TABLE_LESS_COLUMNS: 336397219,
      /** no column name specified for column number @1 in derived table @2 */
      DSQL_DERIVED_FIELD_UNNAMED: 336397220,
      /** column @1 was specified multiple times for derived table @2 */
      DSQL_DERIVED_FIELD_DUP_NAME: 336397221,
      /** Internal dsql error: alias type expected by pass1_expand_select_node */
      DSQL_DERIVED_ALIAS_SELECT: 336397222,
      /** Internal dsql error: alias type expected by pass1_field */
      DSQL_DERIVED_ALIAS_FIELD: 336397223,
      /** Internal dsql error: column position out of range in pass1_union_auto_cast */
      DSQL_AUTO_FIELD_BAD_POS: 336397224,
      /** Recursive CTE member (@1) can refer itself only in FROM clause */
      DSQL_CTE_WRONG_REFERENCE: 336397225,
      /** CTE '@1' has cyclic dependencies */
      DSQL_CTE_CYCLE: 336397226,
      /** Recursive member of CTE can't be member of an outer join */
      DSQL_CTE_OUTER_JOIN: 336397227,
      /** Recursive member of CTE can't reference itself more than once */
      DSQL_CTE_MULT_REFERENCES: 336397228,
      /** Recursive CTE (@1) must be an UNION */
      DSQL_CTE_NOT_A_UNION: 336397229,
      /** CTE '@1' defined non-recursive member after recursive */
      DSQL_CTE_NONRECURS_AFTER_RECURS: 336397230,
      /** Recursive member of CTE '@1' has @2 clause */
      DSQL_CTE_WRONG_CLAUSE: 336397231,
      /** Recursive members of CTE (@1) must be linked with another members via UNION ALL */
      DSQL_CTE_UNION_ALL: 336397232,
      /** Non-recursive member is missing in CTE '@1' */
      DSQL_CTE_MISS_NONRECURSIVE: 336397233,
      /** WITH clause can't be nested */
      DSQL_CTE_NESTED_WITH: 336397234,
      /** column @1 appears more than once in USING clause */
      DSQL_COL_MORE_THAN_ONCE_USING: 336397235,
      /** feature is not supported in dialect @1 */
      DSQL_UNSUPP_FEATURE_DIALECT: 336397236,
      /** CTE "@1" is not used in query */
      DSQL_CTE_NOT_USED: 336397237,
      /** column @1 appears more than once in ALTER VIEW */
      DSQL_COL_MORE_THAN_ONCE_VIEW: 336397238,
      /** @1 is not supported inside IN AUTONOMOUS TRANSACTION block */
      DSQL_UNSUPPORTED_IN_AUTO_TRANS: 336397239,
      /** Unknown node type @1 in dsql/GEN_expr */
      DSQL_EVAL_UNKNODE: 336397240,
      /** Argument for @1 in dialect 1 must be string or numeric */
      DSQL_AGG_WRONGARG: 336397241,
      /** Argument for @1 in dialect 3 must be numeric */
      DSQL_AGG2_WRONGARG: 336397242,
      /** Strings cannot be added to or subtracted from DATE or TIME types */
      DSQL_NODATEORTIME_PM_STRING: 336397243,
      /** Invalid data type for subtraction involving DATE, TIME or TIMESTAMP types */
      DSQL_INVALID_DATETIME_SUBTRACT: 336397244,
      /** Adding two DATE values or two TIME values is not allowed */
      DSQL_INVALID_DATEORTIME_ADD: 336397245,
      /** DATE value cannot be subtracted from the provided data type */
      DSQL_INVALID_TYPE_MINUS_DATE: 336397246,
      /** Strings cannot be added or subtracted in dialect 3 */
      DSQL_NOSTRING_ADDSUB_DIAL3: 336397247,
      /** Invalid data type for addition or subtraction in dialect 3 */
      DSQL_INVALID_TYPE_ADDSUB_DIAL3: 336397248,
      /** Invalid data type for multiplication in dialect 1 */
      DSQL_INVALID_TYPE_MULTIP_DIAL1: 336397249,
      /** Strings cannot be multiplied in dialect 3 */
      DSQL_NOSTRING_MULTIP_DIAL3: 336397250,
      /** Invalid data type for multiplication in dialect 3 */
      DSQL_INVALID_TYPE_MULTIP_DIAL3: 336397251,
      /** Division in dialect 1 must be between numeric data types */
      DSQL_MUSTUSE_NUMERIC_DIV_DIAL1: 336397252,
      /** Strings cannot be divided in dialect 3 */
      DSQL_NOSTRING_DIV_DIAL3: 336397253,
      /** Invalid data type for division in dialect 3 */
      DSQL_INVALID_TYPE_DIV_DIAL3: 336397254,
      /** Strings cannot be negated (applied the minus operator) in dialect 3 */
      DSQL_NOSTRING_NEG_DIAL3: 336397255,
      /** Invalid data type for negation (minus operator) */
      DSQL_INVALID_TYPE_NEG: 336397256,
      /** Cannot have more than 255 items in DISTINCT / UNION DISTINCT list */
      DSQL_MAX_DISTINCT_ITEMS: 336397257,
      /** ALTER CHARACTER SET @1 failed */
      DSQL_ALTER_CHARSET_FAILED: 336397258,
      /** COMMENT ON @1 failed */
      DSQL_COMMENT_ON_FAILED: 336397259,
      /** CREATE FUNCTION @1 failed */
      DSQL_CREATE_FUNC_FAILED: 336397260,
      /** ALTER FUNCTION @1 failed */
      DSQL_ALTER_FUNC_FAILED: 336397261,
      /** CREATE OR ALTER FUNCTION @1 failed */
      DSQL_CREATE_ALTER_FUNC_FAILED: 336397262,
      /** DROP FUNCTION @1 failed */
      DSQL_DROP_FUNC_FAILED: 336397263,
      /** RECREATE FUNCTION @1 failed */
      DSQL_RECREATE_FUNC_FAILED: 336397264,
      /** CREATE PROCEDURE @1 failed */
      DSQL_CREATE_PROC_FAILED: 336397265,
      /** ALTER PROCEDURE @1 failed */
      DSQL_ALTER_PROC_FAILED: 336397266,
      /** CREATE OR ALTER PROCEDURE @1 failed */
      DSQL_CREATE_ALTER_PROC_FAILED: 336397267,
      /** DROP PROCEDURE @1 failed */
      DSQL_DROP_PROC_FAILED: 336397268,
      /** RECREATE PROCEDURE @1 failed */
      DSQL_RECREATE_PROC_FAILED: 336397269,
      /** CREATE TRIGGER @1 failed */
      DSQL_CREATE_TRIGGER_FAILED: 336397270,
      /** ALTER TRIGGER @1 failed */
      DSQL_ALTER_TRIGGER_FAILED: 336397271,
      /** CREATE OR ALTER TRIGGER @1 failed */
      DSQL_CREATE_ALTER_TRIGGER_FAILED: 336397272,
      /** DROP TRIGGER @1 failed */
      DSQL_DROP_TRIGGER_FAILED: 336397273,
      /** RECREATE TRIGGER @1 failed */
      DSQL_RECREATE_TRIGGER_FAILED: 336397274,
      /** CREATE COLLATION @1 failed */
      DSQL_CREATE_COLLATION_FAILED: 336397275,
      /** DROP COLLATION @1 failed */
      DSQL_DROP_COLLATION_FAILED: 336397276,
      /** CREATE DOMAIN @1 failed */
      DSQL_CREATE_DOMAIN_FAILED: 336397277,
      /** ALTER DOMAIN @1 failed */
      DSQL_ALTER_DOMAIN_FAILED: 336397278,
      /** DROP DOMAIN @1 failed */
      DSQL_DROP_DOMAIN_FAILED: 336397279,
      /** CREATE EXCEPTION @1 failed */
      DSQL_CREATE_EXCEPT_FAILED: 336397280,
      /** ALTER EXCEPTION @1 failed */
      DSQL_ALTER_EXCEPT_FAILED: 336397281,
      /** CREATE OR ALTER EXCEPTION @1 failed */
      DSQL_CREATE_ALTER_EXCEPT_FAILED: 336397282,
      /** RECREATE EXCEPTION @1 failed */
      DSQL_RECREATE_EXCEPT_FAILED: 336397283,
      /** DROP EXCEPTION @1 failed */
      DSQL_DROP_EXCEPT_FAILED: 336397284,
      /** CREATE SEQUENCE @1 failed */
      DSQL_CREATE_SEQUENCE_FAILED: 336397285,
      /** CREATE TABLE @1 failed */
      DSQL_CREATE_TABLE_FAILED: 336397286,
      /** ALTER TABLE @1 failed */
      DSQL_ALTER_TABLE_FAILED: 336397287,
      /** DROP TABLE @1 failed */
      DSQL_DROP_TABLE_FAILED: 336397288,
      /** RECREATE TABLE @1 failed */
      DSQL_RECREATE_TABLE_FAILED: 336397289,
      /** CREATE PACKAGE @1 failed */
      DSQL_CREATE_PACK_FAILED: 336397290,
      /** ALTER PACKAGE @1 failed */
      DSQL_ALTER_PACK_FAILED: 336397291,
      /** CREATE OR ALTER PACKAGE @1 failed */
      DSQL_CREATE_ALTER_PACK_FAILED: 336397292,
      /** DROP PACKAGE @1 failed */
      DSQL_DROP_PACK_FAILED: 336397293,
      /** RECREATE PACKAGE @1 failed */
      DSQL_RECREATE_PACK_FAILED: 336397294,
      /** CREATE PACKAGE BODY @1 failed */
      DSQL_CREATE_PACK_BODY_FAILED: 336397295,
      /** DROP PACKAGE BODY @1 failed */
      DSQL_DROP_PACK_BODY_FAILED: 336397296,
      /** RECREATE PACKAGE BODY @1 failed */
      DSQL_RECREATE_PACK_BODY_FAILED: 336397297,
      /** CREATE VIEW @1 failed */
      DSQL_CREATE_VIEW_FAILED: 336397298,
      /** ALTER VIEW @1 failed */
      DSQL_ALTER_VIEW_FAILED: 336397299,
      /** CREATE OR ALTER VIEW @1 failed */
      DSQL_CREATE_ALTER_VIEW_FAILED: 336397300,
      /** RECREATE VIEW @1 failed */
      DSQL_RECREATE_VIEW_FAILED: 336397301,
      /** DROP VIEW @1 failed */
      DSQL_DROP_VIEW_FAILED: 336397302,
      /** DROP SEQUENCE @1 failed */
      DSQL_DROP_SEQUENCE_FAILED: 336397303,
      /** RECREATE SEQUENCE @1 failed */
      DSQL_RECREATE_SEQUENCE_FAILED: 336397304,
      /** DROP INDEX @1 failed */
      DSQL_DROP_INDEX_FAILED: 336397305,
      /** DROP FILTER @1 failed */
      DSQL_DROP_FILTER_FAILED: 336397306,
      /** DROP SHADOW @1 failed */
      DSQL_DROP_SHADOW_FAILED: 336397307,
      /** DROP ROLE @1 failed */
      DSQL_DROP_ROLE_FAILED: 336397308,
      /** DROP USER @1 failed */
      DSQL_DROP_USER_FAILED: 336397309,
      /** CREATE ROLE @1 failed */
      DSQL_CREATE_ROLE_FAILED: 336397310,
      /** ALTER ROLE @1 failed */
      DSQL_ALTER_ROLE_FAILED: 336397311,
      /** ALTER INDEX @1 failed */
      DSQL_ALTER_INDEX_FAILED: 336397312,
      /** ALTER DATABASE failed */
      DSQL_ALTER_DATABASE_FAILED: 336397313,
      /** CREATE SHADOW @1 failed */
      DSQL_CREATE_SHADOW_FAILED: 336397314,
      /** DECLARE FILTER @1 failed */
      DSQL_CREATE_FILTER_FAILED: 336397315,
      /** CREATE INDEX @1 failed */
      DSQL_CREATE_INDEX_FAILED: 336397316,
      /** CREATE USER @1 failed */
      DSQL_CREATE_USER_FAILED: 336397317,
      /** ALTER USER @1 failed */
      DSQL_ALTER_USER_FAILED: 336397318,
      /** GRANT failed */
      DSQL_GRANT_FAILED: 336397319,
      /** REVOKE failed */
      DSQL_REVOKE_FAILED: 336397320,
      /** Recursive member of CTE cannot use aggregate or window function */
      DSQL_CTE_RECURSIVE_AGGREGATE: 336397321,
      /** @2 MAPPING @1 failed */
      DSQL_MAPPING_FAILED: 336397322,
      /** ALTER SEQUENCE @1 failed */
      DSQL_ALTER_SEQUENCE_FAILED: 336397323,
      /** CREATE GENERATOR @1 failed */
      DSQL_CREATE_GENERATOR_FAILED: 336397324,
      /** SET GENERATOR @1 failed */
      DSQL_SET_GENERATOR_FAILED: 336397325,
      /** WITH LOCK can be used only with a single physical table */
      DSQL_WLOCK_SIMPLE: 336397326,
      /** FIRST/SKIP cannot be used with OFFSET/FETCH or ROWS */
      DSQL_FIRSTSKIP_ROWS: 336397327,
      /** WITH LOCK cannot be used with aggregates */
      DSQL_WLOCK_AGGREGATES: 336397328,
      /** WITH LOCK cannot be used with @1 */
      DSQL_WLOCK_CONFLICT: 336397329,
      /** Number of arguments (@1) exceeds the maximum (@2) number of EXCEPTION USING arguments */
      DSQL_MAX_EXCEPTION_ARGUMENTS: 336397330,
      /** String literal with @1 bytes exceeds the maximum length of @2 bytes */
      DSQL_STRING_BYTE_LENGTH: 336397331,
      /** String literal with @1 characters exceeds the maximum length of @2 characters for the @3 character set */
      DSQL_STRING_CHAR_LENGTH: 336397332,
      /** Too many BEGIN...END nesting. Maximum level is @1 */
      DSQL_MAX_NESTING: 336397333,
      /** RECREATE USER @1 failed */
      DSQL_RECREATE_USER_FAILED: 336397334,
      /** the number of fields exceeds the limit for the @1 operator. Expected @2, received @3 */
      DSQL_TABLE_VALUE_MANY_COLUMNS: 336397335,
      /** CREATE SCHEMA @1 failed */
      DSQL_CREATE_SCHEMA_FAILED: 336397336,
      /** DROP SCHEMA @1 failed */
      DSQL_DROP_SCHEMA_FAILED: 336397337,
      /** RECREATE SCHEMA @1 failed */
      DSQL_RECREATE_SCHEMA_FAILED: 336397338,
      /** ALTER SCHEMA @1 failed */
      DSQL_ALTER_SCHEMA_FAILED: 336397339,
      /** CREATE OR ALTER SCHEMA @1 failed */
      DSQL_CREATE_ALTER_SCHEMA_FAILED: 336397340,
      /** CREATE CONSTANT @1 failed */
      DSQL_CREATE_CONST_FAILED: 336397341,
      /** ALTER CONSTANT @1 failed */
      DSQL_ALTER_CONST_FAILED: 336397342,
      /** CREATE OR ALTER CONSTANT @1 failed */
      DSQL_CREATE_ALTER_CONST_FAILED: 336397343,
      /** CREATE TABLESPACE @1 failed */
      DSQL_CREATE_TS_FAILED: 336397344,
      /** ALTER TABLESPACE @1 failed */
      DSQL_ALTER_TS_FAILED: 336397345,
      /** CREATE OR ALTER TABLESPACE @1 failed */
      DSQL_CREATE_ALTER_TS_FAILED: 336397346,
      /** DROP TABLESPACE @1 failed */
      DSQL_DROP_TS_FAILED: 336397347,
      /** RECREATE TABLESPACE @1 failed */
      DSQL_RECREATE_TS_FAILED: 336397348,
      /** unable to open database */
      GSEC_CANT_OPEN_DB: 336723983,
      /** error in switch specifications */
      GSEC_SWITCHES_ERROR: 336723984,
      /** no operation specified */
      GSEC_NO_OP_SPEC: 336723985,
      /** no user name specified */
      GSEC_NO_USR_NAME: 336723986,
      /** add record error */
      GSEC_ERR_ADD: 336723987,
      /** modify record error */
      GSEC_ERR_MODIFY: 336723988,
      /** find/modify record error */
      GSEC_ERR_FIND_MOD: 336723989,
      /** record not found for user: @1 */
      GSEC_ERR_REC_NOT_FOUND: 336723990,
      /** delete record error */
      GSEC_ERR_DELETE: 336723991,
      /** find/delete record error */
      GSEC_ERR_FIND_DEL: 336723992,
      /** find/display record error */
      GSEC_ERR_FIND_DISP: 336723996,
      /** invalid parameter, no switch defined */
      GSEC_INV_PARAM: 336723997,
      /** operation already specified */
      GSEC_OP_SPECIFIED: 336723998,
      /** password already specified */
      GSEC_PW_SPECIFIED: 336723999,
      /** uid already specified */
      GSEC_UID_SPECIFIED: 336724e3,
      /** gid already specified */
      GSEC_GID_SPECIFIED: 336724001,
      /** project already specified */
      GSEC_PROJ_SPECIFIED: 336724002,
      /** organization already specified */
      GSEC_ORG_SPECIFIED: 336724003,
      /** first name already specified */
      GSEC_FNAME_SPECIFIED: 336724004,
      /** middle name already specified */
      GSEC_MNAME_SPECIFIED: 336724005,
      /** last name already specified */
      GSEC_LNAME_SPECIFIED: 336724006,
      /** invalid switch specified */
      GSEC_INV_SWITCH: 336724008,
      /** ambiguous switch specified */
      GSEC_AMB_SWITCH: 336724009,
      /** no operation specified for parameters */
      GSEC_NO_OP_SPECIFIED: 336724010,
      /** no parameters allowed for this operation */
      GSEC_PARAMS_NOT_ALLOWED: 336724011,
      /** incompatible switches specified */
      GSEC_INCOMPAT_SWITCH: 336724012,
      /** Invalid user name (maximum 31 bytes allowed) */
      GSEC_INV_USERNAME: 336724044,
      /** Warning - maximum 8 significant bytes of password used */
      GSEC_INV_PW_LENGTH: 336724045,
      /** database already specified */
      GSEC_DB_SPECIFIED: 336724046,
      /** database administrator name already specified */
      GSEC_DB_ADMIN_SPECIFIED: 336724047,
      /** database administrator password already specified */
      GSEC_DB_ADMIN_PW_SPECIFIED: 336724048,
      /** SQL role name already specified */
      GSEC_SQL_ROLE_SPECIFIED: 336724049,
      /** found unknown switch */
      GSTAT_UNKNOWN_SWITCH: 336920577,
      /** please retry, giving a database name */
      GSTAT_RETRY: 336920578,
      /** Wrong ODS version, expected @1, encountered @2 */
      GSTAT_WRONG_ODS: 336920579,
      /** Unexpected end of database file. */
      GSTAT_UNEXPECTED_EOF: 336920580,
      /** Can't open database file @1 */
      GSTAT_OPEN_ERR: 336920605,
      /** Can't read a database page */
      GSTAT_READ_ERR: 336920606,
      /** System memory exhausted */
      GSTAT_SYSMEMEX: 336920607,
      /** Wrong value for access mode */
      FBSVCMGR_BAD_AM: 336986113,
      /** Wrong value for write mode */
      FBSVCMGR_BAD_WM: 336986114,
      /** Wrong value for reserve space */
      FBSVCMGR_BAD_RS: 336986115,
      /** Unknown tag (@1) in info_svr_db_info block after isc_svc_query() */
      FBSVCMGR_INFO_ERR: 336986116,
      /** Unknown tag (@1) in isc_svc_query() results */
      FBSVCMGR_QUERY_ERR: 336986117,
      /** Unknown switch "@1" */
      FBSVCMGR_SWITCH_UNKNOWN: 336986118,
      /** Wrong value for shutdown mode */
      FBSVCMGR_BAD_SM: 336986159,
      /** could not open file @1 */
      FBSVCMGR_FP_OPEN: 336986160,
      /** could not read file @1 */
      FBSVCMGR_FP_READ: 336986161,
      /** empty file @1 */
      FBSVCMGR_FP_EMPTY: 336986162,
      /** Invalid or missing parameter for switch @1 */
      FBSVCMGR_BAD_ARG: 336986164,
      /** Unknown tag (@1) in isc_info_svc_limbo_trans block after isc_svc_query() */
      FBSVCMGR_INFO_LIMBO: 336986170,
      /** Unknown tag (@1) in isc_spb_tra_state block after isc_svc_query() */
      FBSVCMGR_LIMBO_STATE: 336986171,
      /** Unknown tag (@1) in isc_spb_tra_advise block after isc_svc_query() */
      FBSVCMGR_LIMBO_ADVISE: 336986172,
      /** Wrong value for replica mode */
      FBSVCMGR_BAD_RM: 336986173,
      /** Switches trusted_user and trusted_role are not supported from command line */
      UTL_TRUSTED_SWITCH: 337051649,
      /** Missing parameter for switch @1 */
      NBACKUP_MISSING_PARAM: 337117213,
      /** Only one of -LOCK, -UNLOCK, -FIXUP, -BACKUP or -RESTORE should be specified */
      NBACKUP_ALLOWED_SWITCHES: 337117214,
      /** Unrecognized parameter @1 */
      NBACKUP_UNKNOWN_PARAM: 337117215,
      /** Unknown switch @1 */
      NBACKUP_UNKNOWN_SWITCH: 337117216,
      /** Fetch password can't be used in service mode */
      NBACKUP_NOFETCHPW_SVC: 337117217,
      /** Error working with password file "@1" */
      NBACKUP_PWFILE_ERROR: 337117218,
      /** Switch -SIZE can be used only with -LOCK */
      NBACKUP_SIZE_WITH_LOCK: 337117219,
      /** None of -LOCK, -UNLOCK, -FIXUP, -BACKUP or -RESTORE specified */
      NBACKUP_NO_SWITCH: 337117220,
      /** IO error reading file: @1 */
      NBACKUP_ERR_READ: 337117223,
      /** IO error writing file: @1 */
      NBACKUP_ERR_WRITE: 337117224,
      /** IO error seeking file: @1 */
      NBACKUP_ERR_SEEK: 337117225,
      /** Error opening database file: @1 */
      NBACKUP_ERR_OPENDB: 337117226,
      /** Error in posix_fadvise(@1) for database @2 */
      NBACKUP_ERR_FADVICE: 337117227,
      /** Error creating database file: @1 */
      NBACKUP_ERR_CREATEDB: 337117228,
      /** Error opening backup file: @1 */
      NBACKUP_ERR_OPENBK: 337117229,
      /** Error creating backup file: @1 */
      NBACKUP_ERR_CREATEBK: 337117230,
      /** Unexpected end of database file @1 */
      NBACKUP_ERR_EOFDB: 337117231,
      /** Database @1 is not in state (@2) to be safely fixed up */
      NBACKUP_FIXUP_WRONGSTATE: 337117232,
      /** Database error */
      NBACKUP_ERR_DB: 337117233,
      /** Username or password is too long */
      NBACKUP_USERPW_TOOLONG: 337117234,
      /** Cannot find record for database "@1" backup level @2 in the backup history */
      NBACKUP_LOSTREC_DB: 337117235,
      /** Internal error. History query returned null SCN or GUID */
      NBACKUP_LOSTGUID_DB: 337117236,
      /** Unexpected end of file when reading header of database file "@1" (stage @2) */
      NBACKUP_ERR_EOFHDRDB: 337117237,
      /** Internal error. Database file is not locked. Flags are @1 */
      NBACKUP_DB_NOTLOCK: 337117238,
      /** Internal error. Cannot get backup guid clumplet */
      NBACKUP_LOSTGUID_BK: 337117239,
      /** Internal error. Database page @1 had been changed during backup (page SCN=@2, backup SCN=@3) */
      NBACKUP_PAGE_CHANGED: 337117240,
      /** Database file size is not a multiple of page size */
      NBACKUP_DBSIZE_INCONSISTENT: 337117241,
      /** Level 0 backup is not restored */
      NBACKUP_FAILED_LZBK: 337117242,
      /** Unexpected end of file when reading header of backup file: @1 */
      NBACKUP_ERR_EOFHDRBK: 337117243,
      /** Invalid incremental backup file: @1 */
      NBACKUP_INVALID_INCBK: 337117244,
      /** Unsupported version @1 of incremental backup file: @2 */
      NBACKUP_UNSUPVERS_INCBK: 337117245,
      /** Invalid level @1 of incremental backup file: @2, expected @3 */
      NBACKUP_INVLEVEL_INCBK: 337117246,
      /** Wrong order of backup files or invalid incremental backup file detected, file: @1 */
      NBACKUP_WRONG_ORDERBK: 337117247,
      /** Unexpected end of backup file: @1 */
      NBACKUP_ERR_EOFBK: 337117248,
      /** Error creating database file: @1 via copying from: @2 */
      NBACKUP_ERR_COPY: 337117249,
      /** Unexpected end of file when reading header of restored database file (stage @1) */
      NBACKUP_ERR_EOFHDR_RESTDB: 337117250,
      /** Cannot get backup guid clumplet from L0 backup */
      NBACKUP_LOSTGUID_L0BK: 337117251,
      /** Wrong parameter @1 for switch -D, need ON or OFF */
      NBACKUP_SWITCHD_PARAMETER: 337117255,
      /** Terminated due to user request */
      NBACKUP_USER_STOP: 337117257,
      /** Too complex decompress command (> @1 arguments) */
      NBACKUP_DECO_PARSE: 337117259,
      /** Cannot find record for database "@1" backup GUID @2 in the backup history */
      NBACKUP_LOSTREC_GUID_DB: 337117261,
      /** Switch -SEQ(UENCE) can be used only with -FIXUP or -RESTORE */
      NBACKUP_SEQ_MISUSE: 337117265,
      /** Wrong parameter value for switch @1 */
      NBACKUP_WRONG_PARAM: 337117268,
      /** Switch -CLEAN_HISTORY can be used only with -BACKUP */
      NBACKUP_CLEAN_HIST_MISUSE: 337117269,
      /** -KEEP can be used only with -CLEAN_HISTORY */
      NBACKUP_CLEAN_HIST_MISSED: 337117270,
      /** -KEEP is required with -CLEAN_HISTORY */
      NBACKUP_KEEP_HIST_MISSED: 337117271,
      /** -KEEP can be used one time only */
      NBACKUP_SECOND_KEEP_SWITCH: 337117272,
      /** No backup file provided for incremental restore */
      NBACKUP_MISS_BACKUP_FILE: 337117274,
      /** conflicting actions "@1" and "@2" found */
      TRACE_CONFLICT_ACTS: 337182750,
      /** action switch not found */
      TRACE_ACT_NOTFOUND: 337182751,
      /** switch "@1" must be set only once */
      TRACE_SWITCH_ONCE: 337182752,
      /** value for switch "@1" is missing */
      TRACE_PARAM_VAL_MISS: 337182753,
      /** invalid value ("@1") for switch "@2" */
      TRACE_PARAM_INVALID: 337182754,
      /** unknown switch "@1" encountered */
      TRACE_SWITCH_UNKNOWN: 337182755,
      /** switch "@1" can be used by service only */
      TRACE_SWITCH_SVC_ONLY: 337182756,
      /** switch "@1" can be used by interactive user only */
      TRACE_SWITCH_USER_ONLY: 337182757,
      /** mandatory parameter "@1" for switch "@2" is missing */
      TRACE_SWITCH_PARAM_MISS: 337182758,
      /** parameter "@1" is incompatible with action "@2" */
      TRACE_PARAM_ACT_NOTCOMPAT: 337182759,
      /** mandatory switch "@1" is missing */
      TRACE_MANDATORY_SWITCH_MISS: 337182760,
      /** Legacy name kept for compatibility */
      LIKE_ESCAPE_INVALID: 335544702,
      /** Legacy name kept for compatibility */
      EXCEPTION_FLOAT_DENORMAL_OPERAN: 335544771,
      /** Legacy name kept for compatibility */
      GFIX_OPT_SQL_DIALECT: 335741039,
      /** Legacy name kept for compatibility */
      ISC_SQL_DIALECT_CONFLICT_NUM: 336003079
    };
    exports2.GDSCode = GDSCode;
    +(function makeEnum(_enum) {
      for (var k in _enum)
        _enum[_enum[k]] = k;
      Object.freeze(_enum);
    })(GDSCode);
  }
});

// node_modules/node-firebird/lib/diagnostics.js
var require_diagnostics = __commonJS({
  "node_modules/node-firebird/lib/diagnostics.js"(exports2) {
    "use strict";
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.channels = exports2.DIAGNOSTICS_CHANNELS = void 0;
    exports2.extractEndpoint = extractEndpoint;
    exports2.hasQuerySubscribers = hasQuerySubscribers;
    exports2.nowMs = nowMs;
    exports2.publishQueryStart = publishQueryStart;
    exports2.publishQueryEnd = publishQueryEnd;
    exports2.publishQueryError = publishQueryError;
    exports2.hasPoolCheckoutSubscribers = hasPoolCheckoutSubscribers;
    exports2.publishPoolCheckout = publishPoolCheckout;
    exports2.hasTransactionSubscribers = hasTransactionSubscribers;
    exports2.publishTransaction = publishTransaction;
    var node_diagnostics_channel_1 = __importDefault(require("node:diagnostics_channel"));
    var node_perf_hooks_1 = require("node:perf_hooks");
    exports2.DIAGNOSTICS_CHANNELS = {
      QUERY_START: "firebird:query:start",
      QUERY_END: "firebird:query:end",
      QUERY_ERROR: "firebird:query:error",
      POOL_CHECKOUT: "firebird:pool:checkout",
      TRANSACTION: "firebird:transaction"
    };
    exports2.channels = {
      queryStart: node_diagnostics_channel_1.default.channel(exports2.DIAGNOSTICS_CHANNELS.QUERY_START),
      queryEnd: node_diagnostics_channel_1.default.channel(exports2.DIAGNOSTICS_CHANNELS.QUERY_END),
      queryError: node_diagnostics_channel_1.default.channel(exports2.DIAGNOSTICS_CHANNELS.QUERY_ERROR),
      poolCheckout: node_diagnostics_channel_1.default.channel(exports2.DIAGNOSTICS_CHANNELS.POOL_CHECKOUT),
      transaction: node_diagnostics_channel_1.default.channel(exports2.DIAGNOSTICS_CHANNELS.TRANSACTION)
    };
    function extractEndpoint(options) {
      if (!options) {
        return {};
      }
      return {
        database: options.database || options.filename,
        host: options.host,
        port: options.port
      };
    }
    function hasQuerySubscribers() {
      return exports2.channels.queryStart.hasSubscribers || exports2.channels.queryEnd.hasSubscribers || exports2.channels.queryError.hasSubscribers;
    }
    function nowMs() {
      return node_perf_hooks_1.performance.now();
    }
    function publishQueryStart(query, params, endpointOptions, transaction, batch = false) {
      const tracking = hasQuerySubscribers();
      if (!tracking) {
        return 0;
      }
      const startPerf = node_perf_hooks_1.performance.now();
      if (exports2.channels.queryStart.hasSubscribers) {
        const ep = extractEndpoint(endpointOptions);
        const event = {
          query,
          params,
          database: ep.database,
          host: ep.host,
          port: ep.port,
          transaction,
          batch,
          timestamp: Date.now()
        };
        exports2.channels.queryStart.publish(event);
      }
      return startPerf;
    }
    function publishQueryEnd(startPerf, query, params, endpointOptions, transaction, rowCount, isSelect, batch = false) {
      if (!exports2.channels.queryEnd.hasSubscribers) {
        return;
      }
      const durationMs = startPerf > 0 ? Math.max(0, node_perf_hooks_1.performance.now() - startPerf) : 0;
      const ep = extractEndpoint(endpointOptions);
      const event = {
        query,
        params,
        database: ep.database,
        host: ep.host,
        port: ep.port,
        transaction,
        batch,
        durationMs,
        rowCount,
        isSelect,
        timestamp: Date.now()
      };
      exports2.channels.queryEnd.publish(event);
    }
    function publishQueryError(startPerf, query, params, endpointOptions, transaction, error, batch = false) {
      if (!exports2.channels.queryError.hasSubscribers) {
        return;
      }
      const durationMs = startPerf > 0 ? Math.max(0, node_perf_hooks_1.performance.now() - startPerf) : 0;
      const ep = extractEndpoint(endpointOptions);
      const event = {
        query,
        params,
        database: ep.database,
        host: ep.host,
        port: ep.port,
        transaction,
        batch,
        durationMs,
        error,
        timestamp: Date.now()
      };
      exports2.channels.queryError.publish(event);
    }
    function hasPoolCheckoutSubscribers() {
      return exports2.channels.poolCheckout.hasSubscribers;
    }
    function publishPoolCheckout(pool, startPerf, db, created, error) {
      if (!exports2.channels.poolCheckout.hasSubscribers) {
        return;
      }
      const waitMs = startPerf > 0 ? Math.max(0, node_perf_hooks_1.performance.now() - startPerf) : 0;
      const ep = extractEndpoint(pool.options);
      const event = {
        pool,
        db: db || void 0,
        database: ep.database,
        host: ep.host,
        port: ep.port,
        created,
        waitMs,
        totalCount: pool.totalCount,
        idleCount: pool.idleCount,
        activeCount: pool.activeCount,
        waitingCount: pool.waitingCount,
        error,
        timestamp: Date.now()
      };
      exports2.channels.poolCheckout.publish(event);
    }
    function hasTransactionSubscribers() {
      return exports2.channels.transaction.hasSubscribers;
    }
    function publishTransaction(action, startPerf, endpointOptions, transaction, options, error) {
      if (!exports2.channels.transaction.hasSubscribers) {
        return;
      }
      const durationMs = startPerf > 0 ? Math.max(0, node_perf_hooks_1.performance.now() - startPerf) : 0;
      const ep = extractEndpoint(endpointOptions);
      const event = {
        action,
        transaction,
        database: ep.database,
        host: ep.host,
        port: ep.port,
        options,
        durationMs,
        error,
        timestamp: Date.now()
      };
      exports2.channels.transaction.publish(event);
    }
  }
});

// node_modules/node-firebird/lib/wire/transaction.js
var require_transaction = __commonJS({
  "node_modules/node-firebird/lib/wire/transaction.js"(exports2, module2) {
    "use strict";
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    var callback_1 = require_callback();
    var named_params_1 = require_named_params();
    var utils_1 = require_utils();
    var gdscodes_1 = require_gdscodes();
    function isOldFormat(err) {
      return Boolean(err) && err.gdscode === gdscodes_1.GDSCode.OLD_FORMAT;
    }
    var const_1 = __importDefault(require_const());
    var sql_template_1 = require_sql_template();
    var xsqlvar_1 = require_xsqlvar();
    var query_stream_1 = __importDefault(require_query_stream());
    var batch_stream_1 = __importDefault(require_batch_stream());
    var diagnostics_1 = require_diagnostics();
    function abortError(signal) {
      if (signal && signal.reason instanceof Error)
        return signal.reason;
      var err = new Error("The operation was aborted");
      err.name = "AbortError";
      err.code = "ABORT_ERR";
      return err;
    }
    function hookAbortSignal(connection, signal, callback) {
      var settled = false;
      var onAbort = function() {
        if (!settled)
          connection.cancelOperation(const_1.default.fb_cancel_raise);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      return function(err, result, meta, isSelect) {
        settled = true;
        signal.removeEventListener("abort", onAbort);
        if (callback)
          callback(err, result, meta, isSelect);
      };
    }
    var Transaction = class {
      constructor(connection) {
        this._savepointDepth = 0;
        this.connection = connection;
        this.db = connection.db;
      }
      /**
       * Tagged-template query API: tx.sql`SELECT ... ${value}` (see README).
       * Built lazily — transactions are created per-query internally, and
       * those throwaway instances must not pay for the tag. The compiled text
       * is positional-only, so the namedPlaceholders rewriter is disabled:
       * any `:token` in the template is PSQL (EXECUTE BLOCK), not a
       * placeholder.
       */
      get sql() {
        return this._sql || (this._sql = (0, sql_template_1.makeSqlTag)((text, params, options) => this.queryAsync(text, params, { ...options, namedPlaceholders: false })));
      }
      /**
       * Run `work` inside a savepoint (Firebird 1.5+): on resolve the
       * savepoint is released, on reject the transaction rolls back TO the
       * savepoint — undoing only work's changes — and the error is rethrown,
       * leaving the transaction itself usable. Nestable (each call generates
       * a fresh NF_SP_n name), mirroring db.withTransaction's style and
       * Postgres.js's sql.savepoint().
       *
       * Do NOT run sibling savepoints concurrently on one transaction
       * (Promise.all): Firebird's RELEASE SAVEPOINT also releases every
       * savepoint created after it, so interleaved siblings release each
       * other. Nested (awaited) savepoints are fine.
       */
      async savepoint(work) {
        if (typeof work !== "function") {
          throw new Error("savepoint(work) expects a function");
        }
        const name = "NF_SP_" + ++this._savepointDepth;
        try {
          await this.queryAsync("SAVEPOINT " + name);
          let result;
          try {
            result = await work(this);
          } catch (err) {
            try {
              await this.queryAsync("ROLLBACK TO SAVEPOINT " + name);
              await this.queryAsync("RELEASE SAVEPOINT " + name);
            } catch (rollbackErr) {
              if (err && typeof err === "object") {
                err.savepointRollbackError = rollbackErr;
              }
            }
            throw err;
          }
          await this.queryAsync("RELEASE SAVEPOINT " + name);
          return result;
        } finally {
          this._savepointDepth--;
        }
      }
      /**
       * Drop a statement Firebird reported as outdated (isc_old_format), and
       * any idle cached copy of the same SQL, which is outdated too.
       */
      discardStatement(statement) {
        statement._failed = true;
        statement.release();
        if (statement.query) {
          var spare = this.connection.takeCachedStatement(statement.query);
          if (spare)
            this.connection.dropStatement(spare, void 0);
        }
      }
      /** Per-call options.namedPlaceholders overrides the connection option. */
      namedPlaceholdersEnabled(options) {
        if (options && options.namedPlaceholders !== void 0)
          return !!options.namedPlaceholders;
        return !!(this.connection.options && this.connection.options.namedPlaceholders);
      }
      newStatement(query, callback, options) {
        var cnx = this.connection;
        var self = this;
        var cb = callback;
        var parsed = this.namedPlaceholdersEnabled(options) ? (0, named_params_1.parseNamedPlaceholders)(query) : null;
        var prepare = function(sql, names, serverNames) {
          var deliver = function(err, statement) {
            if (statement) {
              statement.namedParams = serverNames ? statement.input.map(function(p) {
                return p.field || "";
              }) : names;
              statement.serverNamedParams = serverNames;
            }
            cb(err, statement);
          };
          var query_cache = cnx.takeCachedStatement(sql);
          if (query_cache) {
            deliver(null, query_cache);
          } else {
            cnx.prepare(self, sql, false, deliver);
          }
        };
        if (!parsed || !parsed.names) {
          prepare(query, null, false);
          return;
        }
        cnx.supportsNamedParameters(function(supported) {
          if (supported)
            prepare(query, null, true);
          else
            prepare(parsed.sql, parsed.names, false);
        });
      }
      execute(query, params, callback, options) {
        if (params instanceof Function) {
          options = callback;
          callback = params;
          params = void 0;
        }
        if ((0, diagnostics_1.hasQuerySubscribers)()) {
          const rawCallback = callback;
          const endpointOpts = this.connection.options;
          const diagTx = this;
          const diagParams = params;
          const diagStart = (0, diagnostics_1.publishQueryStart)(query, diagParams, endpointOpts, diagTx, false);
          let settled = false;
          callback = function(err, rows, meta, isSelect) {
            if (!settled) {
              settled = true;
              if (err) {
                (0, diagnostics_1.publishQueryError)(diagStart, query, diagParams, endpointOpts, diagTx, err, false);
              } else {
                const rowCount = Array.isArray(rows) ? rows.length : rows && typeof rows === "object" && typeof rows.affectedRows === "number" ? rows.affectedRows : rows !== void 0 ? 1 : void 0;
                (0, diagnostics_1.publishQueryEnd)(diagStart, query, diagParams, endpointOpts, diagTx, rowCount, isSelect, false);
              }
            }
            if (rawCallback) {
              if (arguments.length === 0) {
                rawCallback();
              } else {
                rawCallback(err, rows, meta, isSelect);
              }
            }
          };
        }
        var signal = options && options.signal;
        if (signal) {
          if (signal.aborted) {
            (0, callback_1.doError)(abortError(signal), callback);
            return;
          }
          callback = hookAbortSignal(this.connection, signal, callback);
        }
        var self = this;
        var attempt = function(retried) {
          self.newStatement(query, function(err, statement) {
            if (err || !statement) {
              (0, callback_1.doError)(err, callback);
              return;
            }
            function dropError(err2) {
              statement._failed = true;
              statement.release();
              (0, callback_1.doCallback)(err2, callback);
            }
            statement._prefetchNext = (statement.type === const_1.default.isc_info_sql_stmt_select || statement.type === const_1.default.isc_info_sql_stmt_select_for_upd) && !(options && typeof options === "object" && options.scrollable);
            statement.execute(self, params, function(err2, ret) {
              if (err2) {
                if (!retried && isOldFormat(err2)) {
                  self.discardStatement(statement);
                  attempt(true);
                  return;
                }
                dropError(err2);
                return;
              }
              var withMeta = Boolean(options && typeof options === "object" && options.withMeta && !options.asStream);
              function deliver(rows, isSelect, plainDml) {
                if (!withMeta) {
                  statement.release();
                  if (callback) {
                    if (plainDml) {
                      callback();
                    } else {
                      callback(void 0, rows, statement.output, isSelect);
                    }
                  }
                  return;
                }
                var execWarnings = ret && ret.warnings || [];
                var finalize = function(counts) {
                  statement.release();
                  if (!callback) {
                    return;
                  }
                  var affectedRows = counts ? counts.insertCount + counts.updateCount + counts.deleteCount : Array.isArray(rows) ? rows.length : rows !== void 0 ? 1 : 0;
                  callback(void 0, {
                    rows,
                    fields: (0, xsqlvar_1.describeFields)(statement.output),
                    affectedRows,
                    recordCounts: counts,
                    warnings: execWarnings
                  }, statement.output, isSelect);
                };
                var t = statement.type;
                var isDml = t === const_1.default.isc_info_sql_stmt_insert || t === const_1.default.isc_info_sql_stmt_update || t === const_1.default.isc_info_sql_stmt_delete || t === const_1.default.isc_info_sql_stmt_exec_procedure;
                if (!isDml) {
                  finalize();
                  return;
                }
                self.connection.statementInfo(statement, const_1.default.RECORDS_INFO, function(err3, info) {
                  if (err3) {
                    dropError(err3);
                    return;
                  }
                  finalize((0, xsqlvar_1.parseRecordCounts)(info && info.buffer));
                });
              }
              switch (statement.type) {
                case const_1.default.isc_info_sql_stmt_select:
                // SELECT ... FOR UPDATE [WITH LOCK] is reported as its own
                // statement type but returns a cursor exactly like SELECT
                case const_1.default.isc_info_sql_stmt_select_for_upd:
                  statement.fetchAll(self, function(err3, r) {
                    if (err3) {
                      dropError(err3);
                      return;
                    }
                    deliver(r, true);
                  });
                  break;
                case const_1.default.isc_info_sql_stmt_exec_procedure:
                  if (ret && ret.data && ret.data.length > 0) {
                    self.connection.resolveTextBlobs(self, ret, function(blobErr) {
                      if (blobErr) {
                        dropError(blobErr);
                        return;
                      }
                      deliver(ret.data[0], true);
                    });
                    break;
                  } else if (statement.output.length) {
                    statement.fetch(self, 1, function(err3, fret) {
                      if (err3) {
                        dropError(err3);
                        return;
                      }
                      self.connection.resolveTextBlobs(self, fret, function(blobErr) {
                        if (blobErr) {
                          dropError(blobErr);
                          return;
                        }
                        deliver(fret.data[0], false);
                      });
                    });
                    break;
                  }
                // Fall through is normal
                default:
                  deliver(void 0, false, true);
                  break;
              }
            }, options);
          }, options);
        };
        attempt(false);
      }
      sequentially(query, params, on, callback, options = {}) {
        if (params instanceof Function) {
          options = callback;
          callback = on;
          on = params;
          params = void 0;
        }
        if (on === void 0) {
          throw new Error('Expected "on" delegate.');
        }
        if (callback instanceof Boolean) {
          options = callback;
          callback = void 0;
        }
        var self = this;
        var _on = function(row, i, meta, next) {
          var done = false;
          var finish = function(err) {
            if (done) {
              return;
            }
            done = true;
            next(err);
          };
          try {
            var ret;
            if (on.length >= 3) {
              ret = on(row, i, finish);
            } else {
              ret = on(row, i);
            }
            if (ret && typeof ret.then === "function") {
              ret.then(function() {
                finish();
              }).catch(finish);
            } else if (on.length < 3) {
              finish();
            }
          } catch (err) {
            finish(err);
          }
        };
        if (typeof options === "boolean") {
          options = { asObject: !options, asStream: true, on: _on };
        } else {
          options = {
            asStream: true,
            asObject: true,
            on: _on,
            ...options
          };
        }
        self.execute(query, params, callback, options);
        return self;
      }
      /**
       * Run `query` inside this transaction and return an object-mode
       * Readable emitting one row per chunk, with real backpressure (see
       * Database.queryStream). The transaction is NOT committed when the
       * stream ends — commit or roll back yourself.
       */
      queryStream(query, params, options) {
        return (0, query_stream_1.default)(this, query, params, options);
      }
      /**
       * Bulk-insert Writable running inside this transaction (see
       * Database.batchStream). The transaction is NOT committed or rolled
       * back by the stream — settle it yourself after 'finish'/'error'.
       */
      batchStream(query, options) {
        return (0, batch_stream_1.default)(this, query, options, false);
      }
      query(query, params, callback, options = {}) {
        if (params instanceof Function) {
          callback = params;
          params = void 0;
        }
        if (callback === void 0)
          callback = utils_1.noop;
        options = {
          asObject: true,
          asStream: callback === void 0 || callback === null,
          ...options
        };
        this.execute(query, params, callback, options);
      }
      /**
       * Execute `query` once per row in `rows` using the Firebird 4 batch API
       * (protocol 16+, single network flush). The callback receives a
       * completion object: { recordCount, updateCounts, errors:
       * [{recordNumber, error}], errorRecordNumbers, success }. Per-record
       * failures do NOT roll anything back here — inspect the completion and
       * commit or roll back yourself (or use db.executeBatch for
       * all-or-nothing semantics).
       */
      executeBatch(query, rows, callback, options) {
        var self = this;
        if ((0, diagnostics_1.hasQuerySubscribers)()) {
          const rawCallback = callback;
          const endpointOpts = this.connection.options;
          const diagTx = this;
          const diagStart = (0, diagnostics_1.publishQueryStart)(query, rows, endpointOpts, diagTx, true);
          let settled = false;
          callback = function(err, result) {
            if (!settled) {
              settled = true;
              if (err) {
                (0, diagnostics_1.publishQueryError)(diagStart, query, rows, endpointOpts, diagTx, err, true);
              } else {
                (0, diagnostics_1.publishQueryEnd)(diagStart, query, rows, endpointOpts, diagTx, result ? result.recordCount : Array.isArray(rows) ? rows.length : void 0, false, true);
              }
            }
            if (rawCallback) {
              rawCallback(err, result);
            }
          };
        }
        var attempt = function(retried) {
          self.newStatement(query, function(err, statement) {
            if (err || !statement) {
              (0, callback_1.doError)(err, callback);
              return;
            }
            statement.executeBatch(self, rows, function(err2, result) {
              if (err2 && !retried && isOldFormat(err2)) {
                self.discardStatement(statement);
                attempt(true);
                return;
              }
              if (err2)
                statement._failed = true;
              statement.release();
              if (callback)
                callback(err2, result);
            }, options);
          }, options);
        };
        attempt(false);
      }
      executeBatchAsync(query, rows, options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.executeBatch(query, rows, cb, options);
        });
      }
      commit(callback) {
        this.connection.commit(this, callback);
      }
      rollback(callback) {
        this.connection.rollback(this, callback);
      }
      commitRetaining(callback) {
        this.connection.commitRetaining(this, callback);
      }
      rollbackRetaining(callback) {
        this.connection.rollbackRetaining(this, callback);
      }
      /* Promise / async-await API — wrappers over the callback methods above. */
      queryAsync(query, params, options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.query(query, params, cb, options);
        });
      }
      executeAsync(query, params, options) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.execute(query, params, cb, options);
        });
      }
      sequentiallyAsync(query, params, on, options) {
        if (params instanceof Function) {
          options = on;
          on = params;
          params = void 0;
        }
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.sequentially(query, params, on, cb, options);
        });
      }
      newStatementAsync(query) {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.newStatement(query, cb);
        });
      }
      commitAsync() {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.commit(cb);
        });
      }
      rollbackAsync() {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.rollback(cb);
        });
      }
      commitRetainingAsync() {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.commitRetaining(cb);
        });
      }
      rollbackRetainingAsync() {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.rollbackRetaining(cb);
        });
      }
    };
    module2.exports = Transaction;
  }
});

// node_modules/node-firebird/lib/credentials.js
var require_credentials = __commonJS({
  "node_modules/node-firebird/lib/credentials.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.hasCredentialFunctions = hasCredentialFunctions;
    exports2.resolveCredentials = resolveCredentials;
    var CREDENTIAL_SOURCE = /* @__PURE__ */ Symbol("node-firebird.credentialSource");
    function sourcesOf(options) {
      if (!options)
        return null;
      const kept = options[CREDENTIAL_SOURCE];
      if (kept)
        return kept;
      const user = typeof options.user === "function" ? options.user : void 0;
      const password = typeof options.password === "function" ? options.password : void 0;
      return user || password ? { user, password } : null;
    }
    function hasCredentialFunctions(options) {
      return Boolean(options) && (typeof options.user === "function" || typeof options.password === "function");
    }
    function call(name, fn) {
      return new Promise((resolve) => resolve(fn())).then((value) => {
        if (typeof value !== "string") {
          throw new TypeError("The " + name + " function must return a string (or a promise of one), got " + (value === null ? "null" : typeof value));
        }
        return value;
      });
    }
    function resolveCredentials(options, callback, again = false) {
      const sources = hasCredentialFunctions(options) || again ? sourcesOf(options) : null;
      if (!sources) {
        callback(null, options);
        return;
      }
      Promise.all([
        sources.user ? call("user", sources.user) : options.user,
        sources.password ? call("password", sources.password) : options.password
      ]).then(([user, password]) => {
        const resolved = { ...options, user, password };
        resolved[CREDENTIAL_SOURCE] = sources;
        process.nextTick(callback, null, resolved);
      }, (err) => {
        process.nextTick(callback, err instanceof Error ? err : new Error(String(err)));
      });
    }
  }
});

// node_modules/node-firebird/lib/wire/socket.js
var require_socket = __commonJS({
  "node_modules/node-firebird/lib/wire/socket.js"(exports2, module2) {
    "use strict";
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    var net_1 = __importDefault(require("net"));
    var zlib_1 = __importDefault(require("zlib"));
    var crypto_1 = __importDefault(require("crypto"));
    var Arc4 = class {
      constructor(key) {
        this._s = new Uint8Array(256);
        this._i = 0;
        this._j = 0;
        for (var i = 0; i < 256; i++) {
          this._s[i] = i;
        }
        var j = 0;
        for (var i = 0; i < 256; i++) {
          j = j + this._s[i] + key[i % key.length] & 255;
          var tmp = this._s[i];
          this._s[i] = this._s[j];
          this._s[j] = tmp;
        }
      }
      /**
       * Transform (encrypt/decrypt) data in place.
       * RC4 is symmetric - encrypt and decrypt are the same operation.
       */
      transform(data) {
        var out = Buffer.alloc(data.length);
        for (var n = 0; n < data.length; n++) {
          this._i = this._i + 1 & 255;
          this._j = this._j + this._s[this._i] & 255;
          var tmp = this._s[this._i];
          this._s[this._i] = this._s[this._j];
          this._s[this._j] = tmp;
          var k = this._s[this._s[this._i] + this._s[this._j] & 255];
          out[n] = data[n] ^ k;
        }
        return out;
      }
    };
    var ChaChaCipher = class {
      constructor(key, iv, ivlen, isEncrypt) {
        const opensslIv = Buffer.alloc(16);
        if (ivlen === 8) {
          iv.copy(opensslIv, 8, 0, 8);
        } else if (ivlen === 16) {
          const ctr = iv.readUInt32BE(12);
          opensslIv.writeUInt32LE(ctr, 0);
          iv.copy(opensslIv, 4, 0, 12);
        } else if (ivlen === 12) {
          iv.copy(opensslIv, 4, 0, 12);
        } else {
          throw new Error("Wrong IV length: " + ivlen);
        }
        if (isEncrypt) {
          this._cipher = crypto_1.default.createCipheriv("chacha20", key, opensslIv);
        } else {
          this._cipher = crypto_1.default.createDecipheriv("chacha20", key, opensslIv);
        }
      }
      transform(data) {
        return this._cipher.update(data);
      }
    };
    var Socket = class _Socket {
      static {
        this.Arc4 = Arc4;
      }
      static {
        this.ChaChaCipher = ChaChaCipher;
      }
      /**
       * Whether this runtime's `crypto` module implements the `chacha20`
       * cipher the ChaCha and ChaCha64 wire plugins need. Bun's `node:crypto`
       * does not (oven-sh/bun#8072), nor does an OpenSSL build without it.
       */
      static chachaAvailable() {
        try {
          return typeof crypto_1.default.getCiphers === "function" && crypto_1.default.getCiphers().indexOf("chacha20") !== -1;
        } catch {
          return false;
        }
      }
      constructor(port, host, enableKeepAlive = true, keepAliveInitialDelay = 6e4, ipFamily, socketPath) {
        this.compress = false;
        if (socketPath) {
          this._socket = net_1.default.createConnection({ path: socketPath });
        } else {
          this._socket = net_1.default.createConnection({ port, host, family: ipFamily || 0 });
          this._socket.setNoDelay(true);
          this._socket.setKeepAlive(enableKeepAlive, keepAliveInitialDelay);
        }
        this.compressor = null;
        this.compressorBuffer = [];
        this.decompressor = null;
        this.decompressorBuffer = [];
        this.buffer = null;
        this.encrypt = false;
        this.encryptCipher = null;
        this.decryptCipher = null;
        return new Proxy(this._socket, this);
      }
      /**
       * Decompress and/or decrypt data when received.
       * Override on data event.
       */
      on(event, cb) {
        if (event === "data") {
          const mainCb = cb;
          cb = (data) => {
            if (this.encrypt) {
              data = this.decryptCipher.transform(data);
              if (process.env.FIREBIRD_DEBUG) {
                console.log("[fb-debug] socket.read decrypted: length=%d RX-cipher-offset=%d", data.length, this.decryptCipher._i ?? 0);
                console.log("[fb-debug] socket.read decrypted hex: %s", data.toString("hex"));
              }
            }
            if (this.compress) {
              this.decompressor.write(data, () => {
                mainCb(Buffer.concat(this.decompressorBuffer));
                this.decompressorBuffer = [];
              });
            } else {
              mainCb(data);
            }
          };
        }
        this._socket.on(event, cb);
      }
      /**
       * Compress and/or encrypt data before sending to socket.
       */
      write(data, defer = false) {
        data = Buffer.from(data);
        if (process.env.FIREBIRD_DEBUG) {
          console.log("[fb-debug] socket.write: length=%d bytes=%s encrypt=%s defer=%s", data.length, data.toString("hex"), this.encrypt, defer);
        }
        if (defer) {
          this.buffer = this.buffer ? Buffer.concat([this.buffer, data]) : data;
          return;
        }
        if (!defer && this.buffer) {
          data = Buffer.concat([this.buffer, data]);
          this.buffer = null;
        }
        if (this.compress) {
          this.compressor.write(data, () => {
            var compressedData = Buffer.concat(this.compressorBuffer);
            this.compressorBuffer = [];
            if (this.encrypt) {
              compressedData = this.encryptCipher.transform(compressedData);
            }
            this._socket.write(compressedData);
          });
        } else if (this.encrypt) {
          const out = this.encryptCipher.transform(data);
          if (process.env.FIREBIRD_DEBUG) {
            console.log("[fb-debug] socket.write encrypted: length=%d TX-cipher-offset=%d", out.length, this.encryptCipher._i ?? 0);
          }
          this._socket.write(out);
        } else {
          this._socket.write(data);
        }
      }
      /**
       * Enable compression/decompression on the fly.
       */
      enableCompression() {
        this.compress = true;
        this.decompressor = zlib_1.default.createInflate();
        this.decompressor.on("data", (inflate) => {
          this.decompressorBuffer.push(inflate);
        });
        this.compressor = zlib_1.default.createDeflate({
          flush: zlib_1.default.constants.Z_FULL_FLUSH,
          finishFlush: zlib_1.default.constants.Z_SYNC_FLUSH
        });
        this.compressor.on("data", (deflate) => {
          this.compressorBuffer.push(deflate);
        });
      }
      /**
       * Enable encryption/decryption.
       * @param {Buffer} sessionKey - The session key from SRP authentication.
       * @param {string} [pluginName='Arc4'] - The selected encryption plugin.
       * @param {Buffer} [iv] - The initialization vector (needed for ChaCha/ChaCha64).
       */
      enableEncryption(sessionKey, pluginName = "Arc4", iv) {
        this.installCiphers(_Socket.createCiphers(sessionKey, pluginName, iv));
      }
      /**
       * Build the encrypt/decrypt cipher pair for a wire plugin without
       * touching the socket, so a failure (e.g. no `chacha20` in this
       * runtime) can be reported before `op_crypt` is sent.
       */
      static createCiphers(sessionKey, pluginName = "Arc4", iv) {
        if (pluginName === "Arc4") {
          return { encrypt: new Arc4(sessionKey), decrypt: new Arc4(sessionKey) };
        }
        if (pluginName === "ChaCha" || pluginName === "ChaCha64") {
          const stretchedKey = crypto_1.default.createHash("sha256").update(sessionKey).digest();
          const ivlen = pluginName === "ChaCha64" ? 8 : iv ? iv.length : 16;
          return {
            encrypt: new ChaChaCipher(stretchedKey, iv, ivlen, true),
            decrypt: new ChaChaCipher(stretchedKey, iv, ivlen, false)
          };
        }
        throw new Error("Unsupported encryption plugin: " + pluginName);
      }
      /**
       * Switch the stream to a cipher pair built by `createCiphers`.
       */
      installCiphers(ciphers) {
        this.encryptCipher = ciphers.encrypt;
        this.decryptCipher = ciphers.decrypt;
        this.encrypt = true;
      }
      /**
       * Proxy trap.
       */
      get(target, field) {
        if (field in this) {
          return this[field].bind(this);
        }
        if (typeof target[field] === "function") {
          return target[field].bind(target);
        }
        return target[field];
      }
    };
    module2.exports = Socket;
  }
});

// node_modules/node-firebird/lib/wire/connection.js
var require_connection = __commonJS({
  "node_modules/node-firebird/lib/wire/connection.js"(exports2, module2) {
    "use strict";
    var __createBinding = exports2 && exports2.__createBinding || (Object.create ? (function(o, m, k, k2) {
      if (k2 === void 0) k2 = k;
      var desc = Object.getOwnPropertyDescriptor(m, k);
      if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
        desc = { enumerable: true, get: function() {
          return m[k];
        } };
      }
      Object.defineProperty(o, k2, desc);
    }) : (function(o, m, k, k2) {
      if (k2 === void 0) k2 = k;
      o[k2] = m[k];
    }));
    var __setModuleDefault = exports2 && exports2.__setModuleDefault || (Object.create ? (function(o, v) {
      Object.defineProperty(o, "default", { enumerable: true, value: v });
    }) : function(o, v) {
      o["default"] = v;
    });
    var __importStar = exports2 && exports2.__importStar || /* @__PURE__ */ (function() {
      var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function(o2) {
          var ar = [];
          for (var k in o2) if (Object.prototype.hasOwnProperty.call(o2, k)) ar[ar.length] = k;
          return ar;
        };
        return ownKeys(o);
      };
      return function(mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) {
          for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        }
        __setModuleDefault(result, mod);
        return result;
      };
    })();
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    var events_1 = __importDefault(require("events"));
    var os_1 = __importDefault(require("os"));
    var path_1 = __importDefault(require("path"));
    var serialize_1 = require_serialize();
    var callback_1 = require_callback();
    var srp = __importStar(require_srp());
    var crypt = __importStar(require_unix_crypt());
    var const_1 = __importDefault(require_const());
    var Xsql = __importStar(require_xsqlvar());
    var codepages_1 = require_codepages();
    var service_1 = __importDefault(require_service());
    var database_1 = __importDefault(require_database());
    var statement_1 = __importDefault(require_statement());
    var transaction_1 = __importDefault(require_transaction());
    var utils_1 = require_utils();
    var named_params_1 = require_named_params();
    var credentials_1 = require_credentials();
    var temporal_1 = require_temporal();
    var socket_1 = __importDefault(require_socket());
    var diagnostics_1 = require_diagnostics();
    var authPluginCache = /* @__PURE__ */ new Map();
    var AUTH_PLUGIN_CACHE_MAX = 256;
    function authPluginCacheKey(options) {
      return [
        options.socketPath || "",
        options.host || "",
        options.port || "",
        String(options.user || const_1.default.DEFAULT_USER).toUpperCase()
      ].join("\0");
    }
    function resolveAuthPlugins(options) {
      var list = const_1.default.AUTH_PLUGIN_LIST;
      if (options.authPlugins !== void 0 && options.authPlugins !== null) {
        var raw = Array.isArray(options.authPlugins) ? options.authPlugins : String(options.authPlugins).split(/[\s,;]+/);
        list = [];
        for (var name of raw) {
          name = String(name).trim();
          if (!name)
            continue;
          var canonical = const_1.default.AUTH_PLUGIN_LIST.find(function(p) {
            return p.toLowerCase() === name.toLowerCase();
          });
          if (!canonical) {
            throw new Error("Unknown auth plugin '" + name + "' in authPlugins (supported: " + const_1.default.AUTH_PLUGIN_LIST.join(", ") + ")");
          }
          if (list.indexOf(canonical) === -1)
            list.push(canonical);
        }
        if (!list.length) {
          throw new Error("authPlugins must name at least one auth plugin");
        }
      }
      if (options.pluginName && list.indexOf(options.pluginName) === -1) {
        throw new Error("pluginName '" + options.pluginName + "' is not in authPlugins (" + list.join(", ") + ")");
      }
      return list;
    }
    function authPluginRefused(name, allowed) {
      return new Error("Server requires auth plugin " + name + ", which authPlugins does not allow (" + allowed.join(", ") + ")");
    }
    var legacyAuthWarned = false;
    function warnLegacyAuth(options) {
      if (legacyAuthWarned || options.authPlugins !== void 0 || options.pluginName)
        return;
      legacyAuthWarned = true;
      process.emitWarning("node-firebird logged in with Legacy_Auth (DES-based). It will be opt-in in 3.0: list it in the authPlugins option to keep using it, e.g. authPlugins: ['Srp256', 'Srp', 'Legacy_Auth'], or move the account to SRP.", { type: "DeprecationWarning", code: "FIREBIRD_LEGACY_AUTH" });
    }
    function resetLegacyAuthWarning() {
      legacyAuthWarned = false;
    }
    function clearAuthPluginCache() {
      authPluginCache.clear();
    }
    var KNOWN_CRYPT_PLUGINS = Object.freeze({
      chacha64: "ChaCha64",
      chacha: "ChaCha",
      arc4: "Arc4"
    });
    function parseCryptKeys(keysInput) {
      const result = { plugins: [], ivs: {} };
      if (!keysInput || !keysInput.length) {
        return result;
      }
      if (typeof keysInput === "string") {
        result.plugins = keysInput.split(/[\s,;]+/).filter(Boolean);
        return result;
      }
      if (keysInput[0] >= 32) {
        result.plugins = keysInput.toString("utf8").split(/[\s,;]+/).filter(Boolean);
        return result;
      }
      let pos = 0;
      let currentKeyType = "Symmetric";
      while (pos + 2 <= keysInput.length) {
        const tag = keysInput[pos++];
        const len = keysInput[pos++];
        if (pos + len > keysInput.length) {
          break;
        }
        const val = keysInput.subarray(pos, pos + len);
        pos += len;
        if (tag === 0) {
          currentKeyType = val.toString("utf8");
        } else if (tag === 1 && currentKeyType === "Symmetric") {
          const names = val.toString("utf8").split(/[\s,;]+/).filter(Boolean);
          for (let i = 0; i < names.length; i++) {
            result.plugins.push(names[i]);
          }
        } else if (tag === 3 && currentKeyType === "Symmetric") {
          const nul = val.indexOf(0);
          if (nul > 0) {
            const pName = val.subarray(0, nul).toString("utf8").toLowerCase();
            result.ivs[pName] = Buffer.from(val.subarray(nul + 1));
          }
        }
      }
      return result;
    }
    function parseValueIfJson(value, options) {
      if (options && options.jsonAsObject && typeof value === "string" && (value.startsWith("{") || value.startsWith("["))) {
        try {
          return JSON.parse(value);
        } catch (e) {
        }
      }
      return value;
    }
    function statementCacheLimit(options) {
      const size = options && options.statementCacheSize;
      if (size && size > 0) {
        return Math.floor(size);
      }
      if (options && options.cacheQuery) {
        const legacy = options.maxCachedQuery;
        return legacy && legacy > 0 ? Math.floor(legacy) : 100;
      }
      return 0;
    }
    var SQL_TYPE_NAMES = Xsql.SQL_TYPE_NAMES;
    function textParam(options, value) {
      const codec = Xsql.resolveTextCodec(options);
      const enc = Xsql.resolveTextEncoding(options);
      if (!codec && enc === "utf8") {
        return new Xsql.SQLParamString(value);
      }
      return new Xsql.SQLParamBuffer(Xsql.encodeConnectionText(options, value));
    }
    function applyTypeCast(options, meta, defaultValue) {
      const typeCast = options && options.typeCast;
      if (typeof typeCast !== "function") {
        return defaultValue;
      }
      const column = Xsql.describeField(meta);
      try {
        return typeCast(column, function() {
          return defaultValue;
        });
      } catch (err) {
        console.warn('[node-firebird] typeCast hook threw for column "%s" (%s): %s \u2014 using default value', column.alias || column.field, column.typeName, err && err.message);
        return defaultValue;
      }
    }
    var LOCK_TYPES = {
      shared: const_1.default.isc_tpb_shared,
      protected: const_1.default.isc_tpb_protected,
      exclusive: const_1.default.isc_tpb_exclusive
    };
    function addTableReservations(blr, reserving) {
      if (!reserving)
        return;
      for (var i = 0; i < reserving.length; i++) {
        var r = reserving[i];
        if (!r || typeof r.table !== "string" || r.table === "")
          throw new TypeError("reserving[" + i + "].table must be a table name");
        var mode = r.mode || "read";
        if (mode !== "read" && mode !== "write")
          throw new TypeError("reserving[" + i + "].mode must be 'read' or 'write'");
        var lock = LOCK_TYPES[r.lock || "shared"];
        if (lock === void 0)
          throw new TypeError("reserving[" + i + "].lock must be 'shared', 'protected' or 'exclusive'");
        blr.addString(mode === "write" ? const_1.default.isc_tpb_lock_write : const_1.default.isc_tpb_lock_read, r.table, const_1.default.DEFAULT_ENCODING);
        if (r.schema)
          blr.addString(const_1.default.isc_tpb_lock_table_schema, r.schema, const_1.default.DEFAULT_ENCODING);
        blr.addByte(lock);
      }
    }
    var Connection = class _Connection {
      constructor(host, port, callback, options, db, svc) {
        var self = this;
        this.db = db;
        this.svc = svc;
        this._msg = new serialize_1.XdrWriter(32);
        this._blr = new serialize_1.BlrWriter(32);
        this._queue = [];
        this._detachTimeout;
        this._detachCallback;
        this._detachAuto;
        this._socket = new socket_1.default(port, host, options.enableKeepAlive !== false, options.keepAliveInitialDelay, options.ipFamily, options.socketPath);
        this._pending = [];
        this._isOpened = false;
        this._isClosed = false;
        this._isDetach = false;
        this._isUsed = false;
        this._pooled = options.isPool || false;
        if (options && !options.user)
          options.user = const_1.default.DEFAULT_USER;
        if (options && !options.password)
          options.password = const_1.default.DEFAULT_PASSWORD;
        if (options && options.blobChunkSize && options.blobChunkSize > 65535)
          options.blobChunkSize = 65535;
        if (options && options.blobReadChunkSize && options.blobReadChunkSize > 65535)
          options.blobReadChunkSize = 65535;
        this.options = options;
        this._socketTimeout = options && options.socketTimeout && options.socketTimeout > 0 ? Math.floor(options.socketTimeout) : 0;
        this._watchdogTimer = null;
        this._bind_events(host, port, callback);
        this.error;
        this._retry_connection_id;
        this._retry_connection_interval = options.retryConnectionInterval || 1e3;
        this._statementCacheSize = statementCacheLimit(options);
        this._statementCache = this._statementCacheSize > 0 ? /* @__PURE__ */ new Map() : null;
        this._messageFile = options.messageFile || path_1.default.join(__dirname, "firebird.msg");
      }
      /**
       * Take an idle prepared statement for `query` out of the cache, or null.
       * The statement leaves the cache while in use, so concurrent callers of
       * the same query never share a server-side cursor — they simply prepare
       * a fresh statement and the spare is dropped when released.
       */
      takeCachedStatement(query) {
        const cache = this._statementCache;
        if (!cache) {
          return null;
        }
        const statement = cache.get(query);
        if (!statement) {
          return null;
        }
        cache.delete(query);
        return statement;
      }
      /**
       * Return a statement after use. With the statement cache enabled the
       * statement goes back into the cache as most-recently-used (closing its
       * cursor but keeping the prepared handle), evicting the least-recently
       * used statement over the limit. Failed statements, DDL and spares for
       * an already-cached query are dropped instead.
       */
      releaseStatement(statement, callback) {
        const cache = this._statementCache;
        const cacheable = cache && statement.query && !statement._failed && statement.type !== const_1.default.isc_info_sql_stmt_ddl && !cache.has(statement.query);
        if (!cacheable) {
          this.dropStatement(statement, callback);
          return;
        }
        cache.set(statement.query, statement);
        while (cache.size > this._statementCacheSize) {
          const oldestKey = cache.keys().next().value;
          const oldest = cache.get(oldestKey);
          cache.delete(oldestKey);
          this.dropStatement(oldest, void 0);
        }
        this.closeStatement(statement, callback);
      }
      _clearWatchdog() {
        if (this._watchdogTimer) {
          clearTimeout(this._watchdogTimer);
          this._watchdogTimer = null;
        }
      }
      /**
       * Effective watchdog timeout (in ms) for the oldest non-deferred request
       * currently awaiting a server response, or 0 when no request is in flight
       * or no timeout is configured.
       */
      _activeTimeoutMs() {
        for (var i = 0; i < this._queue.length; i++) {
          var entry = this._queue[i];
          if (entry !== void 0) {
            if (entry._timeoutMs && entry._timeoutMs > 0) {
              return this._socketTimeout > 0 ? Math.min(this._socketTimeout, entry._timeoutMs) : entry._timeoutMs;
            }
            return this._socketTimeout;
          }
        }
        return 0;
      }
      /**
       * Arm, reset, or clear the client-side request watchdog timer. Called
       * when a non-deferred request is queued and whenever socket bytes arrive.
       */
      _refreshWatchdog() {
        this._clearWatchdog();
        if (this._isClosed) {
          return;
        }
        var timeoutMs = this._activeTimeoutMs();
        if (!timeoutMs || timeoutMs <= 0) {
          return;
        }
        var self = this;
        this._watchdogTimer = setTimeout(function() {
          self._watchdogTimer = null;
          if (self._isClosed || self._activeTimeoutMs() <= 0) {
            return;
          }
          var err = new Error("Socket timeout after " + timeoutMs + "ms");
          err.code = "ETIMEDOUT";
          self.error = err;
          self._isClosed = true;
          self._emitError(err);
          self._rejectPending(err);
          if (self._socket) {
            self._socket.destroy();
          }
        }, timeoutMs);
        if (this._watchdogTimer && typeof this._watchdogTimer.unref === "function") {
          this._watchdogTimer.unref();
        }
      }
      // Reject every request that is still awaiting a server response (e.g. a
      // transaction.commit() sent right before the server went away) instead of
      // leaving its callback to hang forever. Requests already in flight cannot
      // be transparently resumed on a reconnect: a fresh attach() hands out new
      // transaction/statement handles, so nothing the server sends back could
      // ever match a callback queued against the old connection.
      _rejectPending(err) {
        this._clearWatchdog();
        var queue = this._queue;
        this._queue = [];
        this._pending = [];
        for (var i = 0; i < queue.length; i++) {
          (0, callback_1.doError)(err, queue[i]);
        }
      }
      /**
       * Deliver a connection-level error to 'error' listeners — and ONLY to
       * listeners. Emitting an unlistened 'error' makes Node throw the error
       * object as an uncaught exception; for errors that originate in
       * background contexts (the reconnect timer, socket-level failures whose
       * operations are separately rejected via _rejectPending) that crashes
       * the process — or, under a test runner, fails whatever unrelated test
       * happens to be running. The failing operations themselves always
       * still receive their error through their own callbacks.
       */
      _emitError(err) {
        if (this.db && typeof this.db.listenerCount === "function" && this.db.listenerCount("error") > 0) {
          this.db.emit("error", err);
        } else if (process.env.FIREBIRD_DEBUG) {
          console.warn("[fb-debug] connection error (no error listener):", err && err.message);
        }
      }
      _bind_events(host, port, callback) {
        var self = this;
        var connectCallback = callback;
        function invokeConnectCallback(err) {
          if (!connectCallback)
            return;
          var cb = connectCallback;
          connectCallback = void 0;
          cb(err);
        }
        self._socket.on("close", function() {
          if (!self._isOpened) {
            return;
          }
          self._isOpened = false;
          self._isClosed = true;
          var lostError = self.error || new Error("Connection to Firebird server was lost.");
          var eventConnection = self.db && self.db._eventConnection;
          if (eventConnection) {
            self.db._eventConnection = null;
            eventConnection._failChannels(lostError);
            eventConnection.shutdown();
          }
          if (self._detachTimeout) {
            clearTimeout(self._detachTimeout);
            self._detachTimeout = void 0;
          }
          var autoDetachCb = self._detachAuto ? self._detachCallback : void 0;
          self._detachAuto = false;
          self._detachCallback = void 0;
          if (!self.db) {
            self._rejectPending(lostError);
            invokeConnectCallback(self.error);
            return;
          }
          self._rejectPending(lostError);
          if (autoDetachCb) {
            autoDetachCb(lostError);
          }
          if (self._isDetach || self.options && self.options.isPool) {
            return;
          }
          self._retry_connection_id = setTimeout(function() {
            (0, credentials_1.resolveCredentials)(self.options, function(credErr, options) {
              if (credErr || !options) {
                self._emitError(credErr);
                return;
              }
              self._socket.removeAllListeners();
              self._socket = null;
              var ctx = new _Connection(host, port, function(_err) {
                ctx.connect(options, function(err) {
                  if (err) {
                    self._emitError(err);
                    return;
                  }
                  ctx.attach(options, function(err2) {
                    if (err2) {
                      self._emitError(err2);
                      return;
                    }
                    self.db.emit("reconnect");
                  }, self.db);
                });
                Object.assign(self, ctx);
              }, options, self.db);
            }, true);
          }, self._retry_connection_interval);
        });
        self._socket.on("error", function(e) {
          self.error = e;
          self._emitError(e);
          invokeConnectCallback(e);
        });
        self._socket.on("connect", function() {
          self._isClosed = false;
          self._isOpened = true;
          invokeConnectCallback();
        });
        var pendingChunks = [];
        var pendingBytes = 0;
        var pendingNeed = 0;
        self._socket.on("data", function(data) {
          var xdr;
          var saved = self._xdr;
          var hadSavedBuffer = Boolean(saved);
          if (!saved) {
            xdr = new serialize_1.XdrReader(data);
          } else {
            pendingChunks.push(data);
            pendingBytes += data.length;
            if (saved.buffer.length + pendingBytes < pendingNeed) {
              self._refreshWatchdog();
              return;
            }
            pendingChunks.unshift(saved.buffer);
            saved.buffer = Buffer.concat(pendingChunks, saved.buffer.length + pendingBytes);
            saved.pos = 0;
            pendingChunks = [];
            pendingBytes = 0;
            pendingNeed = 0;
            xdr = saved;
            delete self._xdr;
          }
          if (process.env.FIREBIRD_DEBUG) {
            console.log("[fb-debug] data event: bytes=%d queue=%d pending=%d xdr.pos=%d savedBuf=%s", xdr.buffer.length, self._queue.length, self._pending.length, xdr.pos, hadSavedBuffer);
          }
          while (xdr.pos < xdr.buffer.length) {
            var cb = self._queue[0], pos = xdr.pos;
            var lazySnapshot = cb ? cb.lazy_count : void 0;
            decodeResponse(xdr, cb, self, self._lowercase_keys, function(err, obj) {
              if (err) {
                var cut = xdr.fcheckpoint !== void 0 ? xdr.fcheckpoint : pos;
                pendingNeed = Math.max(xdr.pos, xdr.buffer.length + 1) - cut;
                if (err instanceof RangeError) {
                  xdr.buffer = xdr.buffer.subarray(cut);
                  xdr.pos = 0;
                  self._xdr = xdr;
                  if (process.env.FIREBIRD_DEBUG) {
                    console.log("[fb-debug] incomplete packet: saved %d bytes at pos=%d need=%d resume=%s queue=%d", xdr.buffer.length, cut, pendingNeed, xdr.fresume || "-", self._queue.length);
                  }
                  if (cb) {
                    if (lazySnapshot === void 0) {
                      delete cb.lazy_count;
                    } else {
                      cb.lazy_count = lazySnapshot;
                    }
                  }
                } else {
                  if (process.env.FIREBIRD_DEBUG) {
                    console.warn(`[fb-debug] unhandled protocol error: ${err.message} pos=${pos} bytes=${xdr.buffer.length} queue=${self._queue.length}`);
                  }
                  xdr.buffer = xdr.buffer.subarray(cut);
                  xdr.pos = 0;
                  self._xdr = xdr;
                }
                return;
              }
              if (xdr.r) {
                delete xdr.r;
              }
              if (obj && obj._isOpEvent) {
                if (process.env.FIREBIRD_DEBUG) {
                  console.log("[fb-debug] async opcode consumed (ignored): queue=%d xdr.pos=%d remaining=%d", self._queue.length, xdr.pos, xdr.buffer.length - xdr.pos);
                }
                return;
              }
              self._queue.shift();
              self._pending.shift();
              if (process.env.FIREBIRD_DEBUG) {
                console.log("[fb-debug] response dispatched: queue remaining=%d pending remaining=%d xdr.pos=%d", self._queue.length, self._pending.length, xdr.pos);
              }
              if (obj && obj.warnings && obj.warnings.length && self.db && typeof self.db.emit === "function") {
                const warnings = obj.warnings;
                for (const w of warnings) {
                  if (w.message === void 0) {
                    w.message = (0, utils_1.lookupMessages)([w]);
                    if (!(0, utils_1.hasMessage)(w.gdscode)) {
                      w.message = "Firebird warning " + w.gdscode + (w.params && w.params.length ? ": " + w.params.join(", ") : "");
                    }
                  }
                }
                process.nextTick(function() {
                  for (const w of warnings) {
                    self.db.emit("warning", w);
                  }
                });
              }
              if (obj && obj.status) {
                obj.message = (0, utils_1.lookupMessages)(obj.status);
              }
              try {
                (0, callback_1.doCallback)(obj, cb);
              } catch (callbackErr) {
                process.nextTick(function() {
                  throw callbackErr;
                });
              }
            });
            if (xdr.pos === 0) {
              break;
            }
          }
          self._refreshWatchdog();
          if (!self._detachAuto || self._pending.length !== 0) {
            return;
          }
          clearTimeout(self._detachTimeout);
          self._detachTimeout = setTimeout(function() {
            self.db.detach(self._detachCallback);
            self._detachAuto = false;
          }, 100);
        });
      }
      disconnect() {
        this._clearWatchdog();
        this._socket.end();
      }
      /**
       * When encryption was skipped for want of a cipher (#492) and the server
       * then refuses the unencrypted attach, say so in its error.
       */
      _annotateCryptError(err) {
        var code = err.gdscode;
        if (this._wireCryptNote && typeof code === "number" && code >= 335545064 && code <= 335545067 && typeof err.message === "string" && err.message.indexOf(this._wireCryptNote) === -1) {
          err.message += " (" + this._wireCryptNote + ")";
        }
        return err;
      }
      /**
       * Round-trip liveness probe (`op_ping` on Protocol 13+ / Firebird 3.0+,
       * falling back to a 1-byte `op_info_database` on Protocol 10–12).
       * Optional `timeout` (ms) bounds how long this ping waits for a reply
       * even when connection-level `socketTimeout` is not set.
       */
      ping(timeout, callback) {
        if (typeof timeout === "function") {
          callback = timeout;
          timeout = void 0;
        }
        if (this._isClosed)
          return this.throwClosed(callback);
        this._pending.push("ping");
        var msg = this._msg;
        msg.pos = 0;
        if (this.accept && this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION13) {
          msg.addInt(const_1.default.op_ping);
        } else {
          var blr = this._blr;
          blr.pos = 0;
          blr.addBytes([const_1.default.isc_info_end]);
          msg.addInt(const_1.default.op_info_database);
          msg.addInt(this.dbhandle || 0);
          msg.addInt(0);
          msg.addBlr(blr);
          msg.addInt(64);
        }
        var qcb = function(err) {
          if (callback)
            callback(err);
        };
        if (typeof timeout === "number" && timeout > 0) {
          qcb._timeoutMs = Math.floor(timeout);
        }
        this._queueEvent(qcb);
      }
      sendOpContAuth(authData, authDataEnc, pluginName) {
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_cont_auth);
        msg.addString(authData, authDataEnc);
        msg.addString(pluginName, const_1.default.DEFAULT_ENCODING);
        msg.addString((this._authPlugins || const_1.default.AUTH_PLUGIN_LIST).join(","), const_1.default.DEFAULT_ENCODING);
        msg.addInt(0);
        this._socket.write(msg.getData());
      }
      sendOpCrypt(encryptPlugin) {
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_crypt);
        msg.addString(encryptPlugin || "Arc4", const_1.default.DEFAULT_ENCODING);
        msg.addString("Symmetric", const_1.default.DEFAULT_ENCODING);
        this._socket.write(msg.getData());
      }
      sendOpCryptKeyCallback(pluginData) {
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_crypt_key_callback);
        msg.addBlr(pluginData);
        this._socket.write(msg.getData());
      }
      /**
       * Send an out-of-band op_cancel packet (protocol 12+ / Firebird 2.5+).
       * The server reads it asynchronously while an operation is executing and
       * makes that operation fail with isc_cancelled (GDSCode.CANCELLED); the
       * op_cancel packet itself has no response, so nothing is queued here.
       */
      cancelOperation(kind, callback) {
        if (typeof kind === "function") {
          callback = kind;
          kind = void 0;
        }
        kind = kind || const_1.default.fb_cancel_raise;
        if (this._isClosed)
          return this.throwClosed(callback);
        if (!this.accept || this.accept.protocolVersion < const_1.default.PROTOCOL_VERSION12) {
          (0, callback_1.doError)(new Error("Query cancellation requires protocol 12+ (Firebird 2.5 or newer)"), callback);
          return;
        }
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_cancel);
        msg.addInt(kind);
        this._socket.write(msg.getData());
        if (callback)
          callback();
      }
      /** Write a prebuilt packet and queue its response callback. */
      _queueEventBuffer(buffer, callback) {
        if (this._isClosed) {
          if (callback)
            callback(new Error("Connection is closed."));
          return;
        }
        this._socket.write(buffer);
        this._queue.push(callback);
        this._refreshWatchdog();
      }
      _queueEvent(callback, defer = false) {
        var self = this;
        if (self._isClosed) {
          if (callback)
            callback(new Error("Connection is closed."));
          return;
        }
        const canDefer = defer && this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION11;
        self._socket.write(self._msg.getData(), canDefer);
        if (canDefer) {
          self._queue.push(void 0);
          if (callback)
            callback();
        } else {
          self._queue.push(callback);
          self._refreshWatchdog();
        }
      }
      connect(options, callback) {
        var allowed;
        try {
          allowed = resolveAuthPlugins(options);
        } catch (e) {
          (0, callback_1.doError)(e, callback);
          return;
        }
        this._authPlugins = allowed;
        var cacheKey = authPluginCacheKey(options);
        var cached = authPluginCache.get(cacheKey);
        var pluginName = options.pluginName || (cached && allowed.indexOf(cached) !== -1 ? cached : void 0) || allowed[0];
        this._offeredAuthPlugin = pluginName;
        var msg = this._msg;
        var blr = this._blr;
        this._pending.push("connect");
        this._authStartTime = Date.now();
        msg.pos = 0;
        blr.pos = 0;
        blr.addString(const_1.default.CNCT_login, options.user, const_1.default.DEFAULT_ENCODING);
        blr.addString(const_1.default.CNCT_plugin_name, pluginName, const_1.default.DEFAULT_ENCODING);
        blr.addString(const_1.default.CNCT_plugin_list, allowed.join(","), const_1.default.DEFAULT_ENCODING);
        var specificData = "";
        if (const_1.default.AUTH_PLUGIN_SRP_LIST.indexOf(pluginName) > -1) {
          const _t0 = Date.now();
          this.clientKeys = srp.clientSeed();
          if (process.env.FIREBIRD_DEBUG) {
            console.log("[fb-debug] srp.clientSeed: %dms", Date.now() - _t0);
          }
          specificData = this.clientKeys.public.toString(16);
          blr.addMultiblockPart(const_1.default.CNCT_specific_data, specificData, const_1.default.DEFAULT_ENCODING);
        } else if (pluginName === const_1.default.AUTH_PLUGIN_LEGACY) {
          specificData = crypt.crypt(options.password, const_1.default.LEGACY_AUTH_SALT).substring(2);
          blr.addMultiblockPart(const_1.default.CNCT_specific_data, specificData, const_1.default.DEFAULT_ENCODING);
        } else {
          (0, callback_1.doError)(new Error("Invalide auth plugin '" + pluginName + "'"), callback);
          return;
        }
        blr.addBytes([const_1.default.CNCT_client_crypt, 4, options.wireCrypt !== void 0 ? options.wireCrypt : const_1.default.WIRE_CRYPT_ENABLE, 0, 0, 0]);
        blr.addString(const_1.default.CNCT_user, os_1.default.userInfo().username || "Unknown", const_1.default.DEFAULT_ENCODING);
        blr.addString(const_1.default.CNCT_host, os_1.default.hostname(), const_1.default.DEFAULT_ENCODING);
        blr.addBytes([const_1.default.CNCT_user_verification, 0]);
        msg.addInt(const_1.default.op_connect);
        msg.addInt(const_1.default.op_attach);
        msg.addInt(const_1.default.CONNECT_VERSION3);
        msg.addInt(const_1.default.ARCHITECTURE_GENERIC);
        msg.addString(options.database || options.filename || (options.manager ? const_1.default.DEFAULT_SVC_NAME : ""), const_1.default.DEFAULT_ENCODING);
        var maxProtocols = options.maxNegotiatedProtocols !== void 0 ? options.maxNegotiatedProtocols : const_1.default.SUPPORTED_PROTOCOL.length;
        var protocolsToSend = const_1.default.SUPPORTED_PROTOCOL;
        if (protocolsToSend.length > maxProtocols) {
          protocolsToSend = protocolsToSend.slice(0, maxProtocols);
        }
        msg.addInt(protocolsToSend.length);
        msg.addBlr(this._blr);
        for (var protocol of protocolsToSend) {
          msg.addInt(protocol[0]);
          msg.addInt(protocol[1]);
          msg.addInt(protocol[2]);
          if (protocol[0] >= const_1.default.PROTOCOL_VERSION13 && options.wireCompression) {
            msg.addInt(protocol[3] | const_1.default.pflag_compress);
          } else {
            msg.addInt(protocol[3]);
          }
          msg.addInt(protocol[4]);
        }
        var self = this;
        function cb(err, ret) {
          if (err) {
            (0, callback_1.doError)(err, callback);
            return;
          }
          if (self._pendingAccept) {
            if (ret && ret.buffer && ret.buffer.length) {
              self._pendingAccept.keys = ret.buffer;
            } else if (ret && ret.keys && ret.keys.length) {
              self._pendingAccept.keys = ret.keys;
            }
            ret = self._pendingAccept;
            delete self._pendingAccept;
          }
          var legacyLogin = !!ret && (ret.pluginName === const_1.default.AUTH_PLUGIN_LEGACY || ret.protocolVersion < const_1.default.PROTOCOL_VERSION13);
          if (legacyLogin && allowed.indexOf(const_1.default.AUTH_PLUGIN_LEGACY) === -1) {
            (0, callback_1.doError)(authPluginRefused(const_1.default.AUTH_PLUGIN_LEGACY, allowed), callback);
            return;
          }
          if (legacyLogin) {
            warnLegacyAuth(options);
          }
          self.accept = ret;
          if (!options.pluginName && ret && const_1.default.AUTH_PLUGIN_SRP_LIST.indexOf(ret.pluginName) !== -1) {
            authPluginCache.delete(cacheKey);
            if (authPluginCache.size >= AUTH_PLUGIN_CACHE_MAX) {
              authPluginCache.delete(authPluginCache.keys().next().value);
            }
            authPluginCache.set(cacheKey, ret.pluginName);
          }
          if (ret && ret.sessionKey && ret.protocolVersion >= const_1.default.PROTOCOL_VERSION13 && options.wireCrypt !== const_1.default.WIRE_CRYPT_DISABLE) {
            var padLen = 40;
            var keyBuf = Buffer.from(ret.sessionKey.toString(16).padStart(padLen, "0"), "hex");
            var parsedKeys = parseCryptKeys(ret.keys);
            var serverPluginsLower = parsedKeys.plugins.map(function(s) {
              return s.toLowerCase();
            });
            var explicitPlugin = options.wireCryptPlugin;
            var candidates;
            if (explicitPlugin !== void 0 && explicitPlugin !== null && explicitPlugin !== "") {
              var rawList = Array.isArray(explicitPlugin) ? explicitPlugin : String(explicitPlugin).split(/[\s,;]+/);
              candidates = rawList.map(function(s) {
                return String(s).trim().toLowerCase();
              }).filter(Boolean);
              for (var ci = 0; ci < candidates.length; ci++) {
                if (!KNOWN_CRYPT_PLUGINS[candidates[ci]]) {
                  (0, callback_1.doError)(new Error("Unsupported wire encryption plugin: " + rawList[ci]), callback);
                  return;
                }
              }
            } else {
              candidates = ["chacha64", "chacha", "arc4"];
            }
            var selectedPlugin = null;
            var selectedIv;
            var chachaOk = socket_1.default.chachaAvailable();
            self._wireCryptNote = void 0;
            var noChaCha = [];
            for (var i = 0; i < candidates.length; i++) {
              var cand = candidates[i];
              if (serverPluginsLower.indexOf(cand) === -1) {
                continue;
              }
              if (!chachaOk && (cand === "chacha64" || cand === "chacha")) {
                noChaCha.push(KNOWN_CRYPT_PLUGINS[cand]);
                continue;
              }
              if (cand === "chacha64") {
                var iv64 = parsedKeys.ivs.chacha64;
                if (!iv64 || iv64.length < 8) {
                  continue;
                }
                selectedPlugin = KNOWN_CRYPT_PLUGINS[cand];
                selectedIv = iv64;
                break;
              }
              if (cand === "chacha") {
                var iv96 = parsedKeys.ivs.chacha;
                if (!iv96 || iv96.length < 12) {
                  continue;
                }
                selectedPlugin = KNOWN_CRYPT_PLUGINS[cand];
                selectedIv = iv96;
                break;
              }
              selectedPlugin = KNOWN_CRYPT_PLUGINS[cand];
              break;
            }
            if (!selectedPlugin) {
              var cryptRequired = options.wireCrypt === const_1.default.WIRE_CRYPT_REQUIRED || explicitPlugin !== void 0 && explicitPlugin !== null && explicitPlugin !== "";
              var offeredDesc = parsedKeys.plugins.length ? parsedKeys.plugins.join(", ") : "none";
              var noChaChaMsg = noChaCha.length ? "Wire encryption plugin " + noChaCha.join(", ") + " needs the chacha20 cipher, which this runtime's crypto module does not provide (server offered: " + offeredDesc + ")" : void 0;
              if (cryptRequired && noChaChaMsg) {
                (0, callback_1.doError)(new Error(noChaChaMsg), callback);
                return;
              }
              self._wireCryptNote = noChaChaMsg;
              if (cryptRequired) {
                var reqDesc = candidates.map(function(c) {
                  return KNOWN_CRYPT_PLUGINS[c] || c;
                }).join(", ");
                (0, callback_1.doError)(new Error("Wire encryption plugin not supported by server (requested: " + reqDesc + ", server offered: " + offeredDesc + ")"), callback);
                return;
              }
              if (callback)
                callback(void 0, ret);
              return;
            }
            var ciphers;
            try {
              ciphers = socket_1.default.createCiphers(keyBuf, selectedPlugin, selectedIv);
            } catch (cipherErr) {
              (0, callback_1.doError)(new Error("Cannot enable wire encryption plugin " + selectedPlugin + ": " + (cipherErr && cipherErr.message || String(cipherErr))), callback);
              return;
            }
            self.sendOpCrypt(selectedPlugin);
            self._socket.installCiphers(ciphers);
            self._pending.push("crypt");
            self._queue.push(function(cryptErr) {
              if (cryptErr) {
                if (!self.error && cryptErr.message === "Connection to Firebird server was lost.") {
                  cryptErr = new Error("Server refused wire encryption plugin " + selectedPlugin);
                }
                (0, callback_1.doError)(cryptErr, callback);
                return;
              }
              if (callback)
                callback(void 0, ret);
            });
            self._refreshWatchdog();
            return;
          }
          if (callback)
            callback(void 0, ret);
        }
        if (process.env.FIREBIRD_DEBUG) {
          console.log("[fb-debug] auth: op_connect sent plugin=%s t=%dms", pluginName, Date.now() - this._authStartTime);
        }
        this._queueEvent(cb);
      }
      attach(options, callback, db) {
        this._lowercase_keys = options.lowercase_keys || const_1.default.DEFAULT_LOWERCASE_KEYS;
        var database = options.database || options.filename;
        if (database == null || database.length === 0) {
          (0, callback_1.doError)(new Error("No database specified"), callback);
          return;
        }
        var user = options.user || const_1.default.DEFAULT_USER;
        var password = options.password || const_1.default.DEFAULT_PASSWORD;
        var role = options.role;
        var self = this;
        var msg = this._msg;
        var blr = this._blr;
        msg.pos = 0;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_dpb_version1);
        blr.addString(const_1.default.isc_dpb_lc_ctype, String(options.encoding || "UTF8").toUpperCase(), const_1.default.DEFAULT_ENCODING);
        if (this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION13) {
          blr.addByte(const_1.default.isc_dpb_utf8_filename);
          blr.addByte(0);
        }
        blr.addString(const_1.default.isc_dpb_user_name, user, const_1.default.DEFAULT_ENCODING);
        if (options.password && !this.accept.authData) {
          if (this.accept.protocolVersion < const_1.default.PROTOCOL_VERSION13) {
            if (this.accept.protocolVersion === const_1.default.PROTOCOL_VERSION10) {
              blr.addString(const_1.default.isc_dpb_password, password, const_1.default.DEFAULT_ENCODING);
            } else {
              blr.addString(const_1.default.isc_dpb_password_enc, crypt.crypt(password, const_1.default.LEGACY_AUTH_SALT).substring(2), const_1.default.DEFAULT_ENCODING);
            }
          }
        }
        if (role)
          blr.addString(const_1.default.isc_dpb_sql_role_name, role, const_1.default.DEFAULT_ENCODING);
        blr.addBytes([const_1.default.isc_dpb_process_id, 4]);
        blr.addInt32(process.pid);
        let processName = process.title || "";
        blr.addString(const_1.default.isc_dpb_process_name, processName.length > 255 ? processName.substring(processName.length - 255, processName.length) : processName, const_1.default.DEFAULT_ENCODING);
        if (this.accept.authData) {
          blr.addString(const_1.default.isc_dpb_specific_auth_data, this.accept.authData, const_1.default.DEFAULT_ENCODING);
        }
        if (options.sessionTimeZone) {
          blr.addString(const_1.default.isc_dpb_session_time_zone, options.sessionTimeZone, const_1.default.DEFAULT_ENCODING);
        }
        if (options.parallelWorkers !== void 0) {
          blr.addNumeric(const_1.default.isc_dpb_parallel_workers, options.parallelWorkers);
        }
        if (options.maxInlineBlobSize !== void 0) {
          blr.addNumeric(const_1.default.isc_dpb_max_inline_blob_size, options.maxInlineBlobSize);
        }
        if (this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION20) {
          const sp = (0, utils_1.buildSchemaSearchPath)(options);
          if (sp) {
            blr.addString(const_1.default.isc_dpb_search_path, sp, const_1.default.DEFAULT_ENCODING);
          }
        }
        msg.addInt(const_1.default.op_attach);
        msg.addInt(0);
        msg.addString(database, const_1.default.DEFAULT_ENCODING);
        msg.addBlr(this._blr);
        var cb = function(err, ret) {
          if (err) {
            (0, callback_1.doError)(self._annotateCryptError(err), callback);
            return;
          }
          self.dbhandle = ret.handle;
          self._features = void 0;
          if (callback)
            callback(void 0, ret);
          if (!db && ret)
            ret.emit("attach", ret);
        };
        if (db) {
          db.connection = this;
          cb.response = db;
        } else {
          cb.response = new database_1.default(this);
          cb.response.removeAllListeners("error");
          cb.response.on("error", utils_1.noop);
        }
        this._queueEvent(cb);
      }
      detach(callback) {
        var self = this;
        self._isUsed = false;
        self._isDetach = true;
        clearTimeout(self._retry_connection_id);
        if (self._isClosed) {
          delete self.dbhandle;
          return this.throwClosed(callback);
        }
        var msg = self._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_detach);
        msg.addInt(0);
        self._queueEvent(function(err, ret) {
          clearTimeout(self._retry_connection_id);
          delete self.dbhandle;
          if (callback)
            callback(err, ret);
        });
      }
      createDatabase(options, callback) {
        this._lowercase_keys = options.lowercase_keys || const_1.default.DEFAULT_LOWERCASE_KEYS;
        var database = options.database || options.filename;
        if (database == null || database.length === 0) {
          (0, callback_1.doError)(new Error("No database specified"), callback);
          return;
        }
        var user = options.user || const_1.default.DEFAULT_USER;
        var password = options.password || const_1.default.DEFAULT_PASSWORD;
        var pageSize = options.pageSize || const_1.default.DEFAULT_PAGE_SIZE;
        var role = options.role;
        var blr = this._blr;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_dpb_version1);
        blr.addString(const_1.default.isc_dpb_set_db_charset, String(options.defaultCharset || options.encoding || "UTF8").toUpperCase(), const_1.default.DEFAULT_ENCODING);
        blr.addString(const_1.default.isc_dpb_lc_ctype, String(options.encoding || "UTF8").toUpperCase(), const_1.default.DEFAULT_ENCODING);
        if (this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION13) {
          blr.addByte(const_1.default.isc_dpb_utf8_filename);
          blr.addByte(0);
        }
        blr.addString(const_1.default.isc_dpb_user_name, user, const_1.default.DEFAULT_ENCODING);
        if (this.accept.protocolVersion < const_1.default.PROTOCOL_VERSION13) {
          if (this.accept.protocolVersion === const_1.default.PROTOCOL_VERSION10) {
            blr.addString(const_1.default.isc_dpb_password, password, const_1.default.DEFAULT_ENCODING);
          } else {
            blr.addString(const_1.default.isc_dpb_password_enc, crypt.crypt(password, const_1.default.LEGACY_AUTH_SALT).substring(2), const_1.default.DEFAULT_ENCODING);
          }
        }
        if (role)
          blr.addString(const_1.default.isc_dpb_sql_role_name, role, const_1.default.DEFAULT_ENCODING);
        blr.addBytes([const_1.default.isc_dpb_process_id, 4]);
        blr.addInt32(process.pid);
        let processName = process.title || "";
        blr.addString(const_1.default.isc_dpb_process_name, processName.length > 255 ? processName.substring(processName.length - 255, processName.length) : processName, const_1.default.DEFAULT_ENCODING);
        if (this.accept.authData) {
          blr.addString(const_1.default.isc_dpb_specific_auth_data, this.accept.authData, const_1.default.DEFAULT_ENCODING);
        }
        if (options.sessionTimeZone) {
          blr.addString(const_1.default.isc_dpb_session_time_zone, options.sessionTimeZone, const_1.default.DEFAULT_ENCODING);
        }
        if (options.parallelWorkers !== void 0) {
          blr.addNumeric(const_1.default.isc_dpb_parallel_workers, options.parallelWorkers);
        }
        if (options.maxInlineBlobSize !== void 0) {
          blr.addNumeric(const_1.default.isc_dpb_max_inline_blob_size, options.maxInlineBlobSize);
        }
        if (this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION20) {
          const sp = (0, utils_1.buildSchemaSearchPath)(options);
          if (sp) {
            blr.addString(const_1.default.isc_dpb_search_path, sp, const_1.default.DEFAULT_ENCODING);
          }
        }
        if (options.owner) {
          blr.addString(const_1.default.isc_dpb_owner, options.owner, const_1.default.DEFAULT_ENCODING);
        }
        blr.addNumeric(const_1.default.isc_dpb_sql_dialect, 3);
        blr.addNumeric(const_1.default.isc_dpb_force_write, 1);
        blr.addNumeric(const_1.default.isc_dpb_overwrite, 1);
        blr.addNumeric(const_1.default.isc_dpb_page_size, pageSize);
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_create);
        msg.addInt(0);
        msg.addString(database, const_1.default.DEFAULT_ENCODING);
        msg.addBlr(blr);
        var self = this;
        var cb = function(err, ret) {
          if (ret)
            self.dbhandle = ret.handle;
          self._features = void 0;
          if (callback)
            callback(err, ret);
          if (!err && ret)
            ret.emit("attach", ret);
        };
        cb.response = new database_1.default(this);
        this._queueEvent(cb);
      }
      dropDatabase(callback) {
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_drop_database);
        msg.addInt(this.dbhandle);
        var self = this;
        this._queueEvent(function(err) {
          self.detach(function() {
            if (self.db)
              self.db._closeEventConnection();
            self.disconnect();
            if (callback)
              callback(err);
          });
        });
      }
      throwClosed(callback) {
        var err = new Error("Connection is closed.");
        this._emitError(err);
        if (callback)
          callback(err);
        return this;
      }
      /** `options` is a resolved options object, a bare isolation array, or
       *  the callback itself when no options are given. */
      startTransaction(options, callback) {
        if (typeof options === "function") {
          var tmp = options;
          options = callback;
          callback = tmp;
        }
        if (Array.isArray(options)) {
          options = {
            isolation: options,
            readOnly: options === const_1.default.ISOLATION_READ_COMMITTED_READ_ONLY
          };
        }
        if (options && options.snapshotNumber != null && !options.isolation)
          options = Object.assign({}, options, { isolation: const_1.default.ISOLATION_REPEATABLE_READ });
        var resolvedOptions = Object.assign({
          autoCommit: false,
          autoUndo: true,
          isolation: const_1.default.ISOLATION_READ_COMMITTED,
          ignoreLimbo: false,
          //lock: [],
          readOnly: false,
          wait: true,
          waitTimeout: 0
        }, options);
        if ((0, diagnostics_1.hasTransactionSubscribers)()) {
          const rawCallback = callback;
          const diagStart = (0, diagnostics_1.nowMs)();
          const endpointOpts = this.options;
          const wrapped = function(err, tx) {
            (0, diagnostics_1.publishTransaction)("start", diagStart, endpointOpts, tx || wrapped.response, resolvedOptions, err || void 0);
            if (rawCallback) {
              rawCallback(err, tx);
            }
          };
          callback = wrapped;
        }
        if (this._isClosed)
          return this.throwClosed(callback);
        this._pending.push("startTransaction");
        var blr = this._blr;
        var msg = this._msg;
        blr.pos = 0;
        msg.pos = 0;
        blr.addByte(const_1.default.isc_tpb_version3);
        blr.addBytes(resolvedOptions.isolation);
        blr.addByte(resolvedOptions.readOnly ? const_1.default.isc_tpb_read : const_1.default.isc_tpb_write);
        if (resolvedOptions.wait) {
          blr.addByte(const_1.default.isc_tpb_wait);
          if (resolvedOptions.waitTimeout) {
            blr.addNumeric(const_1.default.isc_tpb_lock_timeout, resolvedOptions.waitTimeout);
          }
        } else {
          blr.addByte(const_1.default.isc_tpb_nowait);
        }
        if (!resolvedOptions.autoUndo) {
          blr.addByte(const_1.default.isc_tpb_no_auto_undo);
        }
        if (resolvedOptions.autoCommit) {
          blr.addByte(const_1.default.isc_tpb_autocommit);
        }
        if (resolvedOptions.ignoreLimbo) {
          blr.addByte(const_1.default.isc_tpb_ignore_limbo);
        }
        if (resolvedOptions.autoReleaseTempBlobId) {
          blr.addByte(const_1.default.isc_tpb_auto_release_temp_blobid);
        }
        try {
          if (resolvedOptions.snapshotNumber != null) {
            var snapshot = BigInt(resolvedOptions.snapshotNumber);
            if (snapshot <= 0n || snapshot > 0xffffffffffffffffn)
              throw new RangeError("snapshotNumber must be a positive 64-bit integer");
            blr.addByte(const_1.default.isc_tpb_at_snapshot_number);
            blr.addByte(8);
            var snapshotBytes = Buffer.alloc(8);
            snapshotBytes.writeBigUInt64LE(snapshot);
            blr.addBytes(snapshotBytes);
          }
          addTableReservations(blr, resolvedOptions.reserving);
        } catch (e) {
          this._pending.pop();
          (0, callback_1.doError)(e, callback);
          return this;
        }
        msg.addInt(const_1.default.op_transaction);
        msg.addInt(this.dbhandle);
        msg.addBlr(blr);
        callback.response = new transaction_1.default(this);
        this.db.emit("transaction", resolvedOptions);
        this._queueEvent(callback);
      }
      _wrapTransactionDiag(action, transaction, callback) {
        if (!(0, diagnostics_1.hasTransactionSubscribers)()) {
          return callback;
        }
        const rawCallback = callback;
        const diagStart = (0, diagnostics_1.nowMs)();
        const endpointOpts = this.options;
        const wrapped = function(err, obj) {
          (0, diagnostics_1.publishTransaction)(action, diagStart, endpointOpts, transaction, void 0, err || void 0);
          if (rawCallback) {
            rawCallback(err, obj);
          }
        };
        if (rawCallback) {
          if (rawCallback.response !== void 0)
            wrapped.response = rawCallback.response;
          if (rawCallback.statement !== void 0)
            wrapped.statement = rawCallback.statement;
          if (rawCallback.lazy_count !== void 0)
            wrapped.lazy_count = rawCallback.lazy_count;
          if (rawCallback._timeoutMs !== void 0)
            wrapped._timeoutMs = rawCallback._timeoutMs;
        }
        return wrapped;
      }
      commit(transaction, callback) {
        callback = this._wrapTransactionDiag("commit", transaction, callback);
        if (this._isClosed)
          return this.throwClosed(callback);
        this._pending.push("commit");
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_commit);
        msg.addInt(transaction.handle);
        this.db.emit("commit");
        this._queueEvent(callback);
      }
      rollback(transaction, callback) {
        callback = this._wrapTransactionDiag("rollback", transaction, callback);
        if (this._isClosed)
          return this.throwClosed(callback);
        this._pending.push("rollback");
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_rollback);
        msg.addInt(transaction.handle);
        this.db.emit("rollback");
        this._queueEvent(callback);
      }
      commitRetaining(transaction, callback) {
        callback = this._wrapTransactionDiag("commitRetaining", transaction, callback);
        if (this._isClosed)
          return this.throwClosed(callback);
        this._pending.push("commitRetaining");
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_commit_retaining);
        msg.addInt(transaction.handle);
        this._queueEvent(callback);
      }
      rollbackRetaining(transaction, callback) {
        callback = this._wrapTransactionDiag("rollbackRetaining", transaction, callback);
        if (this._isClosed)
          return this.throwClosed(callback);
        this._pending.push("rollbackRetaining");
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_rollback_retaining);
        msg.addInt(transaction.handle);
        this._queueEvent(callback);
      }
      allocateStatement(callback) {
        if (this._isClosed)
          return this.throwClosed(callback);
        this._pending.push("allocateStatement");
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_allocate_statement);
        msg.addInt(this.dbhandle);
        callback.response = new statement_1.default(this);
        this._queueEvent(callback);
      }
      dropStatement(statement, callback) {
        if (this._isClosed)
          return this.throwClosed(callback);
        this._pending.push("dropStatement");
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_free_statement);
        msg.addInt(statement.handle);
        msg.addInt(const_1.default.DSQL_drop);
        this._queueEvent(callback, true);
      }
      closeStatement(statement, callback) {
        if (this._isClosed)
          return this.throwClosed(callback);
        this._pending.push("closeStatement");
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_free_statement);
        msg.addInt(statement.handle);
        msg.addInt(const_1.default.DSQL_close);
        this._queueEvent(callback, true);
      }
      allocateAndPrepareStatement(transaction, query, plan, callback) {
        var self = this;
        var mainCallback = function(err, ret) {
          if (err) {
            if (callback)
              callback(err);
            return;
          }
          mainCallback.response.handle = ret.handle;
          self._finishPrepare(mainCallback.response, ret.buffer, query, callback);
        };
        this._pending.push("allocateAndPrepareStatement");
        var msg = this._msg;
        var blr = this._blr;
        msg.pos = 0;
        blr.pos = 0;
        msg.addInt(const_1.default.op_allocate_statement);
        msg.addInt(this.dbhandle);
        mainCallback.lazy_count = 1;
        const describeBytes = this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION20 ? const_1.default.DESCRIBE_WITH_SCHEMA : const_1.default.DESCRIBE;
        if (process.env.FIREBIRD_DEBUG) {
          console.log("[fb-debug] describeBytes:", describeBytes);
        }
        blr.addBytes(describeBytes);
        if (plan)
          blr.addByte(const_1.default.isc_info_sql_get_plan);
        msg.addInt(const_1.default.op_prepare_statement);
        msg.addInt(transaction.handle);
        msg.addInt(65535);
        msg.addInt(3);
        msg.addStringBuffer(Xsql.encodeConnectionText(this.options, query));
        msg.addBlr(blr);
        msg.addInt(65535);
        if (this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION20) {
          msg.addInt(0);
        }
        mainCallback.lazy_count += 1;
        mainCallback.response = new statement_1.default(this);
        this._queueEvent(mainCallback);
      }
      prepare(transaction, query, plan, callback) {
        var self = this;
        if (this.accept.protocolMinimumType === const_1.default.ptype_lazy_send) {
          self.allocateAndPrepareStatement(transaction, query, plan, callback);
        } else {
          self.allocateStatement(function(err, statement) {
            if (err) {
              (0, callback_1.doError)(err, callback);
              return;
            }
            self.prepareStatement(transaction, statement, query, plan, callback);
          });
        }
      }
      /** `plan` may be the callback itself when no plan flag is given. */
      prepareStatement(transaction, statement, query, plan, callback) {
        if (this._isClosed)
          return this.throwClosed(callback);
        var msg = this._msg;
        var blr = this._blr;
        msg.pos = 0;
        blr.pos = 0;
        if (plan instanceof Function) {
          callback = plan;
          plan = false;
        }
        const describeBytes = this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION20 ? const_1.default.DESCRIBE_WITH_SCHEMA : const_1.default.DESCRIBE;
        blr.addBytes(describeBytes);
        if (plan)
          blr.addByte(const_1.default.isc_info_sql_get_plan);
        msg.addInt(const_1.default.op_prepare_statement);
        msg.addInt(transaction.handle);
        msg.addInt(statement.handle);
        msg.addInt(3);
        msg.addStringBuffer(Xsql.encodeConnectionText(this.options, query));
        msg.addBlr(blr);
        msg.addInt(65535);
        if (this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION20) {
          msg.addInt(0);
        }
        var self = this;
        this._queueEvent(function(err, ret) {
          if (err) {
            if (callback)
              callback(err);
            return;
          }
          self._finishPrepare(statement, ret.buffer, query, callback);
        });
      }
      /**
       * Parse the describe buffer of a freshly-prepared statement, paging any
       * truncated select/bind variable descriptions via op_info_sql with
       * isc_info_sql_sqlda_start before delivering the Statement (issue #446).
       */
      _finishPrepare(statement, buffer, query, callback) {
        var self = this;
        var withSchema = Boolean(this.accept && this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION20);
        var prevSection = -1;
        var prevIndex = -1;
        function fail(err) {
          self.dropStatement(statement, void 0);
          if (callback)
            callback(err);
        }
        function step(buf) {
          var truncated;
          try {
            truncated = describe(buf, statement);
          } catch (err) {
            fail(err);
            return;
          }
          if (!truncated) {
            statement.query = query;
            self.db.emit("query", query);
            if (callback)
              callback(void 0, statement);
            return;
          }
          if (truncated.section === prevSection && truncated.nextIndex <= prevIndex) {
            fail(new Error("Statement metadata description was truncated"));
            return;
          }
          prevSection = truncated.section;
          prevIndex = truncated.nextIndex;
          var items = buildTruncatedDescribeRequest(truncated.section, truncated.nextIndex, withSchema);
          self.statementInfo(statement, items, function(err, info) {
            if (err) {
              fail(err);
              return;
            }
            if (!info || !info.buffer || !info.buffer.length) {
              fail(new Error("Statement metadata description was truncated"));
              return;
            }
            step(info.buffer);
          });
        }
        step(buffer);
      }
      /**
       * Execute a statement once per row using the Firebird 4 batch API
       * (protocol 16+): op_batch_create + op_batch_msg(s) + op_batch_exec +
       * op_batch_rls, all pipelined in a single network flush. Every packet
       * gets an in-order response (op_batch_cs for exec), so the regular
       * response queue keeps everything in sync.
       *
       * rows: array of parameter arrays, one per record. BLOB columns accept
       * Buffers, strings, JSON-able objects or pre-created blob quad ids —
       * values are uploaded as transaction blobs first (all initiated
       * back-to-back so they pipeline) and the batch messages reference their
       * ids. ARRAY columns are not supported. The callback receives a
       * completion object: { recordCount, updateCounts, errors:
       * [{recordNumber, error}], errorRecordNumbers, success }.
       */
      executeBatch(transaction, statement, rows, callback, options) {
        options = options || {};
        if (this._isClosed)
          return this.throwClosed(callback);
        if (!this.accept || this.accept.protocolVersion < const_1.default.PROTOCOL_VERSION16) {
          (0, callback_1.doError)(new Error("executeBatch requires protocol 16+ (Firebird 4.0 or newer)"), callback);
          return;
        }
        var input = statement.input;
        if (!input || !input.length) {
          (0, callback_1.doError)(new Error("executeBatch requires a statement with input parameters"), callback);
          return;
        }
        if (!Array.isArray(rows)) {
          (0, callback_1.doError)(new Error("executeBatch expects an array of parameter rows"), callback);
          return;
        }
        if (rows.length === 0) {
          if (callback)
            callback(void 0, {
              recordCount: 0,
              updateCounts: [],
              errors: [],
              errorRecordNumbers: [],
              success: true
            });
          return;
        }
        for (var i = 0; i < rows.length; i++) {
          if (!Array.isArray(rows[i]) || rows[i].length !== input.length) {
            (0, callback_1.doError)(new Error("executeBatch row " + i + " must be an array of " + input.length + " values"), callback);
            return;
          }
        }
        try {
          validateBatchFixedPointRows(input, rows);
        } catch (err) {
          (0, callback_1.doError)(err, callback);
          return;
        }
        var self = this;
        var blobCols = [];
        for (var bj = 0; bj < input.length; bj++) {
          var bt = input[bj].type;
          if (bt === const_1.default.SQL_BLOB || bt === const_1.default.SQL_QUAD) {
            blobCols.push(bj);
          }
        }
        var needsBlobPass = false;
        if (blobCols.length) {
          outer: for (var ri = 0; ri < rows.length; ri++) {
            for (var ci = 0; ci < blobCols.length; ci++) {
              var bv = rows[ri][blobCols[ci]];
              if (bv !== null && bv !== void 0) {
                needsBlobPass = true;
                break outer;
              }
            }
          }
        }
        if (needsBlobPass) {
          var cloned = rows.map(function(r) {
            return r.slice();
          });
          var pendingBlobs = 1;
          var blobFailure = null;
          var settleBlobs = function(err) {
            if (err && !blobFailure) {
              blobFailure = err;
            }
            if (--pendingBlobs) {
              return;
            }
            if (blobFailure) {
              (0, callback_1.doError)(blobFailure, callback);
              return;
            }
            self._executeBatchEncoded(transaction, statement, cloned, callback, options);
          };
          cloned.forEach(function(row) {
            blobCols.forEach(function(j) {
              var v = row[j];
              if (v === null || v === void 0) {
                return;
              }
              if (v instanceof Xsql.SQLParamQuad) {
                row[j] = v.value;
                return;
              }
              pendingBlobs++;
              self.uploadBlob(transaction, v, function(err, oid) {
                if (!err) {
                  row[j] = oid;
                }
                settleBlobs(err);
              });
            });
          });
          settleBlobs();
          return;
        }
        this._executeBatchEncoded(transaction, statement, rows, callback, options);
      }
      /** Encode and send the batch packets (rows are fully materialized:
       *  blob values already replaced by quad ids by executeBatch). */
      _executeBatchEncoded(transaction, statement, rows, callback, options) {
        var input = statement.input;
        var built;
        try {
          built = buildBatchEncoders(input, Object.assign({}, this.options, options));
        } catch (err) {
          (0, callback_1.doError)(err, callback);
          return;
        }
        var self = this;
        var encoders = built.encoders;
        var chunkSize = options.chunkSize && options.chunkSize > 0 ? options.chunkSize : 500;
        var chunkCount = Math.ceil(rows.length / chunkSize);
        var failure = null;
        var completion = null;
        var remaining = 2 + chunkCount;
        function settle(err) {
          if (err && !failure)
            failure = err;
          remaining--;
          if (remaining > 0)
            return;
          if (failure) {
            (0, callback_1.doError)(failure, callback);
            return;
          }
          var detailed = completion ? completion.detailedErrors : [];
          var errorRecordNumbers = detailed.map(function(e) {
            return e.recordNumber;
          }).concat(completion ? completion.errorRecordNumbers : []);
          if (callback)
            callback(void 0, {
              recordCount: completion ? completion.recordCount : 0,
              updateCounts: completion ? completion.updateCounts : [],
              errors: detailed,
              errorRecordNumbers,
              success: errorRecordNumbers.length === 0
            });
        }
        var msg = this._msg;
        var blr = this._blr;
        var packets = [];
        try {
          msg.pos = 0;
          blr.pos = 0;
          CalcBlr(blr, input);
          msg.addInt(const_1.default.op_batch_create);
          msg.addInt(statement.handle);
          msg.addBlr(blr);
          msg.addInt(built.msglen);
          var pb = buildBatchPb(options);
          msg.addInt(pb.length);
          msg.addParamBuffer(pb);
          packets.push(Buffer.from(msg.getData()));
          for (var c = 0; c < chunkCount; c++) {
            var start = c * chunkSize;
            var end = Math.min(start + chunkSize, rows.length);
            msg.pos = 0;
            msg.addInt(const_1.default.op_batch_msg);
            msg.addInt(statement.handle);
            msg.addInt(end - start);
            for (var i = start; i < end; i++) {
              var row = rows[i];
              var nullBits = new serialize_1.BitSet();
              for (var j = 0; j < input.length; j++) {
                nullBits.set(j, row[j] === null || row[j] === void 0 ? 1 : 0);
              }
              var nullBuffer = nullBits.toBuffer();
              var requireBytes = Math.floor((input.length + 7) / 8);
              var remainingBytes = requireBytes - nullBuffer.length;
              if (nullBuffer.length) {
                msg.addBuffer(nullBuffer);
              }
              if (remainingBytes > 0) {
                msg.addBuffer(Buffer.alloc(remainingBytes));
              }
              msg.addAlignment(requireBytes);
              for (var j = 0; j < input.length; j++) {
                if (row[j] !== null && row[j] !== void 0) {
                  encoders[j](msg, row[j]);
                }
              }
            }
            packets.push(Buffer.from(msg.getData()));
          }
          msg.pos = 0;
          msg.addInt(const_1.default.op_batch_exec);
          msg.addInt(statement.handle);
          msg.addInt(transaction.handle);
          packets.push(Buffer.from(msg.getData()));
          msg.pos = 0;
          msg.addInt(const_1.default.op_batch_rls);
          msg.addInt(statement.handle);
          packets.push(Buffer.from(msg.getData()));
        } catch (err) {
          (0, callback_1.doError)(err, callback);
          return;
        }
        var execIndex = packets.length - 2;
        for (var p = 0; p < packets.length; p++) {
          this._pending.push("executeBatch");
          if (p === execIndex) {
            this._queueEventBuffer(packets[p], function(err, ret) {
              if (!err && ret && ret.batchCompletion) {
                completion = ret.batchCompletion;
                settle();
              } else {
                settle(err || new Error("op_batch_exec did not return a completion state"));
              }
            });
          } else if (p === packets.length - 1) {
            this._queueEventBuffer(packets[p], function() {
            });
          } else {
            this._queueEventBuffer(packets[p], function(err) {
              settle(err);
            });
          }
        }
      }
      /** `params` may be the callback itself when the statement has no parameters. */
      executeStatement(transaction, statement, params, callback, custom) {
        if (this._isClosed)
          return this.throwClosed(callback);
        if (typeof params === "function") {
          callback = params;
          params = void 0;
        }
        const temporalError = (0, temporal_1.temporalUnavailable)(custom && custom.temporal !== void 0 ? custom : this.options);
        if (temporalError) {
          if (callback)
            callback(temporalError);
          return;
        }
        this._pending.push("executeStatement");
        var self = this;
        var op = const_1.default.op_execute;
        if (statement.type === const_1.default.isc_info_sql_stmt_exec_procedure && statement.output.length) {
          op = const_1.default.op_execute2;
        }
        function PrepareParams(params2, input2, callback2, onError) {
          var value, meta;
          var ret = new Array(params2.length);
          function putBlobData(index, value2, callback3) {
            self.createBlob2(transaction, function(err, blob) {
              var b;
              var streamValue = value2;
              var isStream = Boolean(streamValue && streamValue.readable);
              if (Buffer.isBuffer(value2))
                b = value2;
              else if (typeof value2 === "string")
                b = Xsql.encodeConnectionText(self.options, value2);
              else if (!isStream)
                b = Xsql.encodeConnectionText(self.options, JSON.stringify(value2));
              var chunkSize = self.options.blobChunkSize || 1024;
              if (Buffer.isBuffer(b)) {
                bufferReader(b, chunkSize, function(b2, next) {
                  self.batchSegments(blob, b2, next);
                }, function() {
                  ret[index] = new Xsql.SQLParamQuad(blob.oid);
                  self.closeBlob(blob, callback3, false);
                });
                return;
              }
              var isReading = false;
              var isEnd = false;
              streamValue.on("data", function(chunk) {
                if (chunk.length <= chunkSize) {
                  self.batchSegments(blob, chunk, function() {
                    if (isEnd && !isReading) {
                      ret[index] = new Xsql.SQLParamQuad(blob.oid);
                      self.closeBlob(blob, callback3, false);
                    }
                  });
                  return;
                }
                streamValue.pause();
                isReading = true;
                bufferReader(chunk, chunkSize, function(b2, next) {
                  self.batchSegments(blob, b2, next);
                }, function() {
                  isReading = false;
                  if (isEnd) {
                    ret[index] = new Xsql.SQLParamQuad(blob.oid);
                    self.closeBlob(blob, callback3, false);
                  } else
                    streamValue.resume();
                });
              });
              streamValue.on("end", function() {
                isEnd = true;
                if (isReading)
                  return;
                if (!isReading) {
                  ret[index] = new Xsql.SQLParamQuad(blob.oid);
                  self.closeBlob(blob, callback3, false);
                }
              });
            });
          }
          function convert(i) {
            value = params2[i];
            meta = input2[i];
            if (statement.connection.options && statement.connection.options.jsonAsObject && value !== null && value !== void 0 && typeof value === "object" && !(value instanceof Date) && !(value instanceof Buffer) && !(0, temporal_1.isTemporalObject)(value)) {
              if (typeof value.pipe !== "function") {
                value = JSON.stringify(value);
              }
            }
            if (value === null || value === void 0) {
              switch (meta.type) {
                case const_1.default.SQL_VARYING:
                case const_1.default.SQL_NULL:
                case const_1.default.SQL_TEXT:
                  ret[i] = new Xsql.SQLParamString(null);
                  break;
                case const_1.default.SQL_DOUBLE:
                case const_1.default.SQL_FLOAT:
                case const_1.default.SQL_D_FLOAT:
                  ret[i] = new Xsql.SQLParamDouble(null);
                  break;
                case const_1.default.SQL_TYPE_DATE:
                case const_1.default.SQL_TYPE_TIME:
                case const_1.default.SQL_TIMESTAMP:
                  ret[i] = new Xsql.SQLParamDate(null);
                  break;
                case const_1.default.SQL_TIME_TZ:
                case const_1.default.SQL_TIME_TZ_EX:
                  ret[i] = new Xsql.SQLParamTimeTz(null);
                  break;
                case const_1.default.SQL_TIMESTAMP_TZ:
                case const_1.default.SQL_TIMESTAMP_TZ_EX:
                  ret[i] = new Xsql.SQLParamTimeStampTz(null);
                  break;
                case const_1.default.SQL_BLOB:
                case const_1.default.SQL_ARRAY:
                case const_1.default.SQL_QUAD:
                  ret[i] = new Xsql.SQLParamQuad(null);
                  break;
                case const_1.default.SQL_LONG:
                case const_1.default.SQL_SHORT:
                case const_1.default.SQL_INT64:
                case const_1.default.SQL_BOOLEAN:
                  ret[i] = new Xsql.SQLParamInt(null);
                  break;
                case const_1.default.SQL_DEC16:
                  ret[i] = new Xsql.SQLParamDecFloat16(null);
                  break;
                case const_1.default.SQL_DEC34:
                  ret[i] = new Xsql.SQLParamDecFloat34(null);
                  break;
                default:
                  ret[i] = new Xsql.SQLParamString(null);
              }
              return false;
            } else {
              var tkind = meta.type === const_1.default.SQL_BLOB ? null : (0, temporal_1.temporalKind)(value);
              if (tkind) {
                ret[i] = temporalParam(self.options, value, tkind, meta.type);
                return false;
              }
              switch (meta.type) {
                case const_1.default.SQL_BLOB:
                  return true;
                case const_1.default.SQL_DEC16:
                case const_1.default.SQL_DEC34: {
                  const isDec16 = meta.type === const_1.default.SQL_DEC16;
                  if (typeof value === "number" || typeof value === "bigint") {
                    ret[i] = isDec16 ? new Xsql.SQLParamDecFloat16(value) : new Xsql.SQLParamDecFloat34(value);
                  } else if (Buffer.isBuffer(value) && value.length === (isDec16 ? 8 : 16)) {
                    ret[i] = isDec16 ? new Xsql.SQLParamDecFloat16(value) : new Xsql.SQLParamDecFloat34(value);
                  } else {
                    ret[i] = textParam(self.options, String(value));
                  }
                  return false;
                }
                case const_1.default.SQL_TIMESTAMP:
                case const_1.default.SQL_TYPE_DATE:
                case const_1.default.SQL_TYPE_TIME:
                  if (value instanceof Date || typeof value === "string")
                    ret[i] = new Xsql.SQLParamDate(value);
                  else
                    ret[i] = new Xsql.SQLParamDate(new Date(value));
                  return false;
                case const_1.default.SQL_TIME_TZ:
                case const_1.default.SQL_TIME_TZ_EX:
                  if (value instanceof Date)
                    ret[i] = new Xsql.SQLParamTimeTz(value);
                  else if (typeof value === "number")
                    ret[i] = new Xsql.SQLParamTimeTz(new Date(value));
                  else
                    ret[i] = textParam(self.options, String(value));
                  return false;
                case const_1.default.SQL_TIMESTAMP_TZ:
                case const_1.default.SQL_TIMESTAMP_TZ_EX:
                  if (value instanceof Date)
                    ret[i] = new Xsql.SQLParamTimeStampTz(value);
                  else if (typeof value === "number")
                    ret[i] = new Xsql.SQLParamTimeStampTz(new Date(value));
                  else
                    ret[i] = textParam(self.options, String(value));
                  return false;
                default:
                  if (Buffer.isBuffer(value)) {
                    ret[i] = new Xsql.SQLParamOctets(value);
                  } else {
                    switch (typeof value) {
                      case "bigint":
                        if (self.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION16) {
                          ret[i] = new Xsql.SQLParamInt128(value);
                        } else if (value >= INT64_MIN && value <= INT64_MAX) {
                          ret[i] = new Xsql.SQLParamInt64(value);
                        } else {
                          ret[i] = textParam(self.options, value.toString());
                        }
                        break;
                      case "number":
                        if (value % 1 === 0) {
                          if (value >= const_1.default.MIN_INT && value <= const_1.default.MAX_INT)
                            ret[i] = new Xsql.SQLParamInt(value);
                          else
                            ret[i] = new Xsql.SQLParamInt64(value);
                        } else
                          ret[i] = new Xsql.SQLParamDouble(value);
                        break;
                      case "string":
                        ret[i] = textParam(self.options, value);
                        break;
                      case "boolean":
                        ret[i] = new Xsql.SQLParamBool(value, meta.type === const_1.default.SQL_BOOLEAN);
                        break;
                      default:
                        ret[i] = textParam(self.options, String(value));
                        break;
                    }
                  }
                  return false;
              }
            }
          }
          function step(i) {
            if (i === params2.length) {
              callback2(ret);
              return;
            }
            var isBlob;
            try {
              isBlob = convert(i);
            } catch (err) {
              onError(err instanceof Error ? err : new Error(String(err)));
              return;
            }
            if (isBlob)
              putBlobData(i, value, function() {
                step(i + 1);
              });
            else
              step(i + 1);
          }
          step(0);
        }
        var input = statement.input;
        if (input.length) {
          var paramArray;
          var inputNames = input.map(function(p) {
            return p.field || "";
          });
          if (!(params instanceof Array)) {
            if ((0, named_params_1.isNamedParamsObject)(params) && inputNames.every(Boolean)) {
              var record = params;
              var byName = {};
              for (var key of Object.keys(record)) {
                Xsql.setCell(byName, key.charAt(0) === ":" ? key.substring(1) : key, record[key]);
              }
              try {
                paramArray = (0, named_params_1.bindNamedParams)(inputNames, byName, true);
              } catch (err) {
                self._pending.pop();
                callback(err);
                return;
              }
            } else if (params !== void 0) {
              paramArray = [params];
            } else {
              paramArray = [];
            }
          } else {
            paramArray = params;
          }
          if (paramArray.length !== input.length) {
            self._pending.pop();
            callback(new Error("Expected parameters: (params=" + paramArray.length + " vs. expected=" + input.length + ") - " + statement.query));
            return;
          }
          PrepareParams(paramArray, input, function(prms) {
            self.sendExecute(op, statement, transaction, callback, prms);
          }, function(err) {
            self._pending.pop();
            callback(err);
          });
          return;
        }
        this.sendExecute(op, statement, transaction, callback);
      }
      sendExecute(op, statement, transaction, callback, parameters) {
        var msg = this._msg;
        var blr = this._blr;
        msg.pos = 0;
        blr.pos = 0;
        msg.addInt(op);
        msg.addInt(statement.handle);
        msg.addInt(transaction.handle);
        if (parameters && parameters.length) {
          CalcBlr(blr, parameters);
          msg.addBlr(blr);
          msg.addInt(0);
          msg.addInt(1);
          if (this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION13) {
            var nullBits = new serialize_1.BitSet();
            for (var i = 0; i < parameters.length; i++) {
              nullBits.set(i, parameters[i].value === null ? 1 : 0);
            }
            var nullBuffer = nullBits.toBuffer();
            var requireBytes = Math.floor((parameters.length + 7) / 8);
            var remainingBytes = requireBytes - nullBuffer.length;
            if (nullBuffer.length) {
              msg.addBuffer(nullBuffer);
            }
            if (remainingBytes > 0) {
              msg.addBuffer(Buffer.alloc(remainingBytes));
            }
            msg.addAlignment(requireBytes);
            for (var i = 0; i < parameters.length; i++) {
              if (parameters[i].value !== null) {
                parameters[i].encode(msg);
              }
            }
          } else {
            for (var i = 0; i < parameters.length; i++) {
              parameters[i].encode(msg);
              if (parameters[i].value !== null) {
                msg.addInt(0);
              }
            }
          }
        } else {
          msg.addBlr(blr);
          msg.addInt(0);
          msg.addInt(0);
        }
        if (op === const_1.default.op_execute2) {
          var outputBlr = new serialize_1.BlrWriter(32);
          if (statement.output && statement.output.length) {
            CalcBlr(outputBlr, statement.output, true);
            msg.addBlr(outputBlr);
          } else {
            msg.addBlr(outputBlr);
          }
          msg.addInt(0);
        }
        if (this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION16) {
          msg.addInt(statement.options?.timeout || 0);
        }
        if (this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION18) {
          msg.addInt(statement.options?.scrollable ? 1 : 0);
        }
        if (this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION19) {
          msg.addInt(statement.options?.maxInlineBlobSize !== void 0 ? statement.options.maxInlineBlobSize : this.options?.maxInlineBlobSize || 0);
        }
        callback.statement = statement;
        this._queueEvent(callback);
        statement._prefetch = null;
        if (statement._prefetchNext && op === const_1.default.op_execute && !this._isClosed && this._queue.length === 1) {
          const batch = { settled: false, waiter: null };
          statement._prefetch = batch;
          this.fetch(statement, transaction, resolveFetchSize(statement, this.options), function(err, ret) {
            batch.settled = true;
            batch.err = err;
            batch.ret = ret;
            const waiter = batch.waiter;
            batch.waiter = null;
            if (waiter)
              waiter(err, ret);
          });
        }
        statement._prefetchNext = false;
      }
      /** `count` may be the callback itself when no fetch size is given. */
      fetch(statement, transaction, count, callback) {
        var msg = this._msg;
        var blr = this._blr;
        msg.pos = 0;
        blr.pos = 0;
        if (typeof count === "function") {
          callback = count;
          count = void 0;
        }
        msg.addInt(const_1.default.op_fetch);
        msg.addInt(statement.handle);
        CalcBlr(blr, statement.output, true);
        msg.addBlr(blr);
        msg.addInt(0);
        msg.addInt((typeof count === "number" ? count : Number(count)) || resolveFetchSize(statement, this.options));
        callback.statement = statement;
        this._queueEvent(callback);
      }
      fetchScroll(statement, transaction, direction, offset, count, callback) {
        if (typeof count === "function") {
          callback = count;
          count = void 0;
        }
        if (typeof offset === "function") {
          callback = offset;
          offset = void 0;
          count = void 0;
        }
        var msg = this._msg;
        var blr = this._blr;
        msg.pos = 0;
        blr.pos = 0;
        let dirInt = 0;
        if (typeof direction === "number") {
          dirInt = direction;
        } else if (typeof direction === "string") {
          const dirUpper = direction.toUpperCase();
          switch (dirUpper) {
            case "NEXT":
              dirInt = 0;
              break;
            case "PRIOR":
              dirInt = 1;
              break;
            case "FIRST":
              dirInt = 2;
              break;
            case "LAST":
              dirInt = 3;
              break;
            case "ABSOLUTE":
              dirInt = 4;
              break;
            case "RELATIVE":
              dirInt = 5;
              break;
            default:
              throw new Error("Invalid fetch direction: " + direction);
          }
        }
        const offsetVal = offset || 0;
        const fetchCount = count || 1;
        msg.addInt(const_1.default.op_fetch_scroll);
        msg.addInt(statement.handle);
        CalcBlr(blr, statement.output, true);
        msg.addBlr(blr);
        msg.addInt(0);
        msg.addInt(fetchCount);
        msg.addInt(dirInt);
        msg.addInt(offsetVal);
        callback.statement = statement;
        this._queueEvent(callback);
      }
      /**
       * The fb_feature_* bytes the server reports for this attachment
       * (fb_info_features). Asked once per connection with op_info_database,
       * and only on Protocol 16+ (Firebird 4): older servers answer an empty
       * list without a round trip. A failed probe also answers an empty list.
       */
      features(callback) {
        if (this._features !== void 0) {
          callback(this._features);
          return;
        }
        if (!this.accept || this.accept.protocolVersion < const_1.default.PROTOCOL_VERSION16 || this._isClosed) {
          callback([]);
          return;
        }
        var waiters = this._featuresWaiters;
        if (waiters) {
          waiters.push(callback);
          return;
        }
        waiters = this._featuresWaiters = [callback];
        var self = this;
        this.databaseInfo([const_1.default.fb_info_features, const_1.default.isc_info_end], function(err, info) {
          var features = err ? [] : parseInfoBytes(info && info.buffer, const_1.default.fb_info_features);
          self._features = features;
          self._featuresWaiters = void 0;
          for (var i = 0; i < waiters.length; i++)
            waiters[i](features);
        });
      }
      /**
       * Whether the server parses `:name` parameters itself (Firebird 6,
       * fb_feature_named_parameters). Servers older than Protocol 20 answer
       * false without a round trip; a failed probe also means false, since the
       * client-side rewrite works everywhere.
       */
      supportsNamedParameters(callback) {
        if (!this.accept || this.accept.protocolVersion < const_1.default.PROTOCOL_VERSION20) {
          callback(false);
          return;
        }
        this.features(function(features) {
          callback(features.indexOf(const_1.default.fb_feature_named_parameters) !== -1);
        });
      }
      /**
       * Whether the server supports ALTER SESSION RESET (Firebird 4+,
       * fb_feature_session_reset).
       */
      supportsSessionReset(callback) {
        this.features(function(features) {
          callback(features.indexOf(const_1.default.fb_feature_session_reset) !== -1);
        });
      }
      /** op_info_database with the given info items. */
      databaseInfo(items, callback) {
        if (this._isClosed)
          return this.throwClosed(callback);
        this._pending.push("databaseInfo");
        var msg = this._msg;
        var blr = this._blr;
        msg.pos = 0;
        blr.pos = 0;
        blr.addBytes(items);
        msg.addInt(const_1.default.op_info_database);
        msg.addInt(this.dbhandle || 0);
        msg.addInt(0);
        msg.addBlr(blr);
        msg.addInt(1024);
        this._queueEvent(callback);
      }
      /**
       * Query runtime information about a prepared statement via op_info_sql
       * (e.g. Const.RECORDS_INFO for the per-verb DML row counts). The
       * response is a plain op_response whose buffer holds the info clusters.
       */
      statementInfo(statement, items, callback) {
        if (this._isClosed)
          return this.throwClosed(callback);
        this._pending.push("statementInfo");
        var msg = this._msg;
        var blr = this._blr;
        msg.pos = 0;
        blr.pos = 0;
        blr.addBytes(items);
        msg.addInt(const_1.default.op_info_sql);
        msg.addInt(statement.handle);
        msg.addInt(0);
        msg.addBlr(blr);
        msg.addInt(65535);
        this._queueEvent(callback);
      }
      /**
       * Resolve the pending blobAsText fetches of a decoded row batch
       * (ret.arrBlob) and write the text back into ret.data. Reads run
       * sequentially to respect Firebird's per-connection open-blob-handle
       * limit (issue #387). Used by fetchAll for cursors and by
       * transaction.execute for op_execute2 singletons (EXECUTE PROCEDURE /
       * RETURNING — issue #305, whose blobs never resolved before).
       */
      resolveTextBlobs(transaction, ret, callback) {
        const self = this;
        const fns = ret && ret.arrBlob || [];
        if (!fns.length) {
          return callback();
        }
        const read = (index) => {
          if (index >= fns.length) {
            return callback();
          }
          fns[index](transaction).then((blob) => {
            Xsql.setCell(Xsql.nestCell(ret.data[blob.row], blob.table), blob.column, applyTypeCast(self.options, blob.meta || {}, parseValueIfJson(blob.value, self.options)));
            read(index + 1);
          }, callback);
        };
        read(0);
      }
      fetchAll(statement, transaction, callback) {
        const self = this;
        const custom = statement.options || {};
        const asStream = custom.asStream && custom.on;
        const fetchSize = resolveFetchSize(statement, this.options);
        const data = asStream ? null : [];
        let streamIndex = 0;
        const loop = (err, ret) => {
          if (err) {
            callback(err);
            return;
          }
          if (ret && ret.data && ret.data.length) {
            self.resolveTextBlobs(transaction, ret, (blobErr) => {
              if (blobErr) {
                callback(blobErr);
                return;
              }
              doSynchronousLoop(ret.data, (row, _i, next) => {
                const pos = asStream ? streamIndex++ : data.push(row) - 1;
                if (asStream) {
                  executeStreamRow(custom, row, pos, statement.output, next);
                } else {
                  next();
                }
              }, (streamErr) => {
                if (streamErr) {
                  callback(streamErr);
                  return;
                }
                if (ret.fetched) {
                  callback(void 0, data || []);
                } else {
                  self.fetch(statement, transaction, fetchSize, loop);
                }
              });
            });
            return;
          }
          if (ret && ret.fetched) {
            callback(void 0, data || []);
          } else {
            self.fetch(statement, transaction, fetchSize, loop);
          }
        };
        const prefetched = statement._prefetch;
        statement._prefetch = null;
        if (prefetched) {
          if (prefetched.settled)
            loop(prefetched.err, prefetched.ret);
          else
            prefetched.waiter = loop;
          return;
        }
        this.fetch(statement, transaction, fetchSize, loop);
      }
      openBlob(blob, transaction, callback) {
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_open_blob);
        msg.addInt(transaction.handle);
        msg.addQuad(blob);
        this._queueEvent(callback);
      }
      closeBlob(blob, callback, defer = true) {
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_close_blob);
        msg.addInt(blob.handle);
        this._queueEvent(callback, defer);
      }
      getSegment(blob, callback) {
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_get_segment);
        msg.addInt(blob.handle);
        msg.addInt(this.options.blobReadChunkSize || 1024);
        msg.addInt(0);
        this._queueEvent(callback);
      }
      createBlob2(transaction, callback) {
        var msg = this._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_create_blob2);
        msg.addInt(0);
        msg.addInt(transaction.handle);
        msg.addInt(0);
        msg.addInt(0);
        this._queueEvent(callback);
      }
      batchSegments(blob, buffer, callback) {
        var msg = this._msg;
        var blr = this._blr;
        msg.pos = 0;
        blr.pos = 0;
        msg.addInt(const_1.default.op_batch_segments);
        msg.addInt(blob.handle);
        msg.addInt(buffer.length + 2);
        blr.addBuffer(buffer);
        msg.addBlr(blr);
        this._queueEvent(callback);
      }
      /**
       * Create a transaction blob, upload `value` (Buffer, string, or a
       * JSON-able object) and deliver its quad id. executeBatch's blob
       * pre-pass uses this: batch messages reference pre-created transaction
       * blobs (the batch parameter buffer's default BLOB_NONE policy), just
       * like the classic execute path stores blob params.
       */
      uploadBlob(transaction, value, callback) {
        var self = this;
        var b;
        if (Buffer.isBuffer(value)) {
          b = value;
        } else if (typeof value === "string") {
          b = Xsql.encodeConnectionText(this.options, value);
        } else {
          b = Xsql.encodeConnectionText(this.options, JSON.stringify(value));
        }
        self.createBlob2(transaction, function(err, blob) {
          if (err) {
            return callback(err);
          }
          var chunkSize = self.options.blobChunkSize || 1024;
          var segmentError = null;
          bufferReader(b, chunkSize, function(part, next) {
            self.batchSegments(blob, part, function(segErr) {
              if (segErr && !segmentError) {
                segmentError = segErr;
              }
              next();
            });
          }, function() {
            self.closeBlob(blob, function(closeErr) {
              callback(segmentError || closeErr, blob.oid);
            }, false);
          });
        });
      }
      svcattach(options, callback, svc) {
        this._lowercase_keys = options.lowercase_keys || const_1.default.DEFAULT_LOWERCASE_KEYS;
        var database = options.database || options.filename;
        var user = options.user || const_1.default.DEFAULT_USER;
        var password = options.password || const_1.default.DEFAULT_PASSWORD;
        var role = options.role;
        var msg = this._msg;
        var blr = this._blr;
        msg.pos = 0;
        blr.pos = 0;
        blr.addBytes([const_1.default.isc_dpb_version2, const_1.default.isc_dpb_version2]);
        blr.addString(const_1.default.isc_dpb_lc_ctype, "UTF8", const_1.default.DEFAULT_ENCODING);
        if (this.accept.protocolVersion >= const_1.default.PROTOCOL_VERSION13) {
          blr.addByte(const_1.default.isc_dpb_utf8_filename);
          blr.addByte(0);
        }
        blr.addString(const_1.default.isc_dpb_user_name, user, const_1.default.DEFAULT_ENCODING);
        if (this.accept.protocolVersion < const_1.default.PROTOCOL_VERSION13) {
          if (this.accept.protocolVersion === const_1.default.PROTOCOL_VERSION10) {
            blr.addString(const_1.default.isc_dpb_password, password, const_1.default.DEFAULT_ENCODING);
          } else {
            blr.addString(const_1.default.isc_dpb_password_enc, crypt.crypt(password, const_1.default.LEGACY_AUTH_SALT).substring(2), const_1.default.DEFAULT_ENCODING);
          }
        }
        blr.addByte(const_1.default.isc_dpb_dummy_packet_interval);
        blr.addByte(4);
        blr.addBytes([120, 10, 0, 0]);
        if (role)
          blr.addString(const_1.default.isc_dpb_sql_role_name, role, const_1.default.DEFAULT_ENCODING);
        msg.addInt(const_1.default.op_service_attach);
        msg.addInt(0);
        msg.addString(const_1.default.DEFAULT_SVC_NAME, const_1.default.DEFAULT_ENCODING);
        msg.addBlr(this._blr);
        var self = this;
        var cb = function(err, ret) {
          if (err) {
            (0, callback_1.doError)(err, callback);
            return;
          }
          self.svchandle = ret.handle;
          if (callback)
            callback(void 0, ret);
        };
        if (svc) {
          svc.connection = this;
          cb.response = svc;
        } else {
          cb.response = new service_1.default(this);
          cb.response.removeAllListeners("error");
          cb.response.on("error", utils_1.noop);
        }
        this._queueEvent(cb);
      }
      svcstart(spbaction, callback) {
        var msg = this._msg;
        var blr = this._blr;
        msg.pos = 0;
        msg.addInt(const_1.default.op_service_start);
        msg.addInt(this.svchandle);
        msg.addInt(0);
        msg.addBlr(spbaction);
        this._queueEvent(callback);
      }
      svcquery(spbquery, resultbuffersize, timeout, callback) {
        if (resultbuffersize > const_1.default.MAX_BUFFER_SIZE) {
          (0, callback_1.doError)(new Error("Buffer is too big"), callback);
          return;
        }
        var msg = this._msg;
        var blr = this._blr;
        msg.pos = 0;
        blr.pos = 0;
        blr.addByte(const_1.default.isc_spb_current_version);
        msg.addInt(const_1.default.op_service_info);
        msg.addInt(this.svchandle);
        msg.addInt(0);
        msg.addBlr(blr);
        blr.pos = 0;
        blr.addBytes(spbquery);
        msg.addBlr(blr);
        msg.addInt(resultbuffersize);
        this._queueEvent(callback);
      }
      svcdetach(callback, _force) {
        var self = this;
        self._isUsed = false;
        self._isDetach = true;
        if (self._isClosed) {
          delete self.svchandle;
          (0, callback_1.doError)(new Error("Connection is closed."), callback);
          return;
        }
        var msg = self._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_service_detach);
        msg.addInt(this.svchandle);
        self._queueEvent(function(err, ret) {
          delete self.svchandle;
          if (callback)
            callback(err, ret);
        });
      }
      auxConnection(eventid, callback) {
        if (typeof eventid === "function") {
          callback = eventid;
          eventid = 0;
        }
        var self = this;
        if (self._isClosed)
          return this.throwClosed(callback);
        var msg = self._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_connect_request);
        msg.addInt(1);
        msg.addInt(self.dbhandle);
        msg.addInt(eventid);
        if (process.env.FIREBIRD_DEBUG) {
          console.log("[fb-debug] auxConnection: sending op_connect_request(53) dbhandle=%d eventid=%d queue_before=%d xdr_saved=%s", self.dbhandle, eventid, self._queue.length, Boolean(self._xdr));
        }
        function cb(err, ret) {
          if (err) {
            if (process.env.FIREBIRD_DEBUG) {
              console.log("[fb-debug] auxConnection: op_connect_request error: %s queue=%d", err.message, self._queue.length);
            }
            (0, callback_1.doError)(err, callback);
            return;
          }
          var buf = ret.buffer;
          var socket_info;
          if (self.options.socketPath) {
            var advertised = buf.toString("utf8");
            var name = advertised.slice(Math.max(advertised.lastIndexOf("/"), advertised.lastIndexOf("\\")) + 1);
            socket_info = { family: 0, port: 0, host: "", path: path_1.default.join(path_1.default.dirname(self.options.socketPath), name) };
          } else {
            socket_info = {
              family: buf.readInt16BE(0),
              port: buf.readUInt16BE(2),
              host: buf.readUInt8(4) + "." + buf.readUInt8(5) + "." + buf.readUInt8(6) + "." + buf.readUInt8(7)
            };
          }
          if (process.env.FIREBIRD_DEBUG) {
            console.log("[fb-debug] auxConnection: op_response ok \u2192 aux family=%d port=%d host=%s queue=%d", socket_info.family, socket_info.port, socket_info.host, self._queue.length);
          }
          callback(void 0, socket_info);
        }
        this._queueEvent(cb);
      }
      queEvents(events, eventid, callback) {
        var self = this;
        if (this._isClosed)
          return this.throwClosed(callback);
        var msg = this._msg;
        var blr = this._blr;
        blr.pos = 0;
        msg.pos = 0;
        msg.addInt(const_1.default.op_que_events);
        msg.addInt(this.dbhandle);
        blr.addByte(1);
        for (var event in events) {
          var event_buffer = Buffer.from(event, "utf8");
          if (event_buffer.length < 1 || event_buffer.length > 127) {
            (0, callback_1.doError)(new Error("Firebird event names must be between 1 and 127 UTF-8 bytes."), callback);
            return;
          }
          blr.addByte(event_buffer.length);
          blr.addBytes(event_buffer);
          blr.addInt32(events[event]);
        }
        msg.addBlr(blr);
        msg.addInt(0);
        msg.addInt(0);
        msg.addInt(eventid);
        function cb(err, ret) {
          if (err) {
            (0, callback_1.doError)(err, callback);
            return;
          }
          callback(null, ret);
        }
        this._queueEvent(cb);
      }
      closeEvents(eventid, callback) {
        var self = this;
        if (this._isClosed)
          return this.throwClosed(callback);
        var msg = self._msg;
        msg.pos = 0;
        msg.addInt(const_1.default.op_cancel_events);
        msg.addInt(self.dbhandle);
        msg.addInt(eventid);
        function cb(err, _ret) {
          if (err) {
            (0, callback_1.doError)(err, callback);
            return;
          }
          callback(null);
        }
        this._queueEvent(cb);
      }
    };
    var opcodeNames = Object.fromEntries(Object.entries(const_1.default).filter(([k]) => k.startsWith("op_")).map(([k, v]) => [v, k]));
    function decodeResponse(data, callback, cnx, lowercase_keys, cb) {
      let delivered = false;
      const deliver = cb;
      cb = function(err, obj) {
        delivered = true;
        return deliver(err, obj);
      };
      try {
        do {
          var r = data.r || data.readInt();
          if (data.r) {
            data.r = null;
          }
          if (r === const_1.default.op_dummy) {
            continue;
          }
          if (r === const_1.default.op_inline_blob) {
            readInlineBlob(data, cnx);
            r = const_1.default.op_dummy;
          }
        } while (r === const_1.default.op_dummy);
        if (process.env.FIREBIRD_DEBUG) {
          console.log("[fb-debug] decodeResponse: opcode=%d(%s) pos=%d buflen=%d", r, opcodeNames[r] || "unknown", data.pos, data.buffer.length);
        }
        var item, op, response;
        const textOptions = cnx && cnx.options && !cnx.svc && !cnx.options.manager ? cnx.options : void 0;
        switch (r) {
          case const_1.default.op_reject: {
            var errReject = new Error("Connection rejected by Firebird server");
            (0, callback_1.doError)(errReject, callback);
            return cb(errReject);
          }
          case const_1.default.op_response:
            if (callback) {
              response = callback.response || {};
            } else {
              response = {};
            }
            let loop = function(err) {
              if (err) {
                return cb(err);
              } else {
                if (callback && callback.lazy_count) {
                  callback.lazy_count--;
                  if (callback.lazy_count > 0) {
                    r = data.readInt();
                    parseOpResponse(data, response, loop, textOptions);
                  } else {
                    cb(null, response);
                  }
                } else {
                  cb(null, response);
                }
              }
            };
            return parseOpResponse(data, response, loop, textOptions);
          case const_1.default.op_batch_cs: {
            var statementHandle = data.readInt();
            var recordCount = data.readInt();
            var updatesCount = data.readInt();
            var vectorsCount = data.readInt();
            var simpleErrorsCount = data.readInt();
            var updateCounts = new Array(updatesCount);
            for (var bi = 0; bi < updatesCount; bi++) {
              updateCounts[bi] = data.readInt();
            }
            var detailedErrors = [];
            for (var bi = 0; bi < vectorsCount; bi++) {
              var recordNumber = data.readInt();
              var vector = readStatusVector(data, textOptions);
              var recordError = new Error((0, utils_1.lookupMessages)(vector.status) || "Batch record failed");
              if (vector.status.length) {
                recordError.gdscode = vector.status[0].gdscode;
                recordError.gdsparams = vector.status[0].params;
              }
              if (vector.sqlcode !== void 0) {
                recordError.sqlcode = vector.sqlcode;
              }
              detailedErrors.push({ recordNumber, error: recordError });
            }
            var errorRecordNumbers = [];
            for (var bi = 0; bi < simpleErrorsCount; bi++) {
              errorRecordNumbers.push(data.readInt());
            }
            var completion = {
              statementHandle,
              recordCount,
              updateCounts,
              detailedErrors,
              errorRecordNumbers
            };
            return cb(null, { batchCompletion: completion });
          }
          case const_1.default.op_fetch_response:
          case const_1.default.op_sql_response: {
            var statement = callback.statement;
            var output = statement.output;
            var custom = statement.options || {};
            var isOpFetch = r === const_1.default.op_fetch_response;
            statement.nbrowsfetched = statement.nbrowsfetched || 0;
            var resume = data.fresume;
            var arrBlob;
            var sqlResponseTrailerPending = false;
            if (resume) {
              arrBlob = data.farrblob;
            } else {
              delete data.fcols;
              delete data.ftables;
              arrBlob = [];
              data.fstatus = isOpFetch ? data.readInt() : 0;
              data.fcount = data.readInt();
              data.frows = [];
              if (custom.asObject) {
                const nest = Xsql.resolveNestTables(custom, cnx.options);
                const transform = Xsql.resolveKeyTransform(custom, cnx.options);
                const columnKeys = Xsql.computeColumnKeys(output, nest, lowercase_keys, transform);
                data.fcols = columnKeys.map((k) => k.key);
                if (nest === true) {
                  data.ftables = columnKeys.map((k) => k.table);
                }
              }
              sqlResponseTrailerPending = !isOpFetch && !data.fcount;
            }
            data.fresume = void 0;
            data.fcheckpoint = void 0;
            data.farrblob = void 0;
            const frows = data.frows;
            const fcols = data.fcols;
            const ftables = data.ftables;
            const lowerV13 = statement.connection.accept.protocolVersion < const_1.default.PROTOCOL_VERSION13;
            const nullBitsLen = output.length + 7 >>> 3;
            const decodeOptions = custom.dateStrings !== void 0 || custom.temporal !== void 0 ? Object.assign({}, cnx.options, custom.dateStrings !== void 0 ? { dateStrings: custom.dateStrings } : null, custom.temporal !== void 0 ? { temporal: custom.temporal } : null) : cnx.options;
            const suspend = function(at, phase2, blobMark) {
              arrBlob.length = blobMark;
              data.pos = at;
              data.r = r;
              data.fresume = phase2;
              data.fcheckpoint = at;
              data.farrblob = arrBlob;
              return cb(new RangeError("Packet is not complete"));
            };
            var phase = resume || "row";
            var checkpoint;
            while (true) {
              if (phase === "row") {
                if (!data.fcount || data.fstatus === 100) {
                  break;
                }
                checkpoint = data.pos;
                const blobMark = arrBlob.length;
                const rowIndex = frows.length;
                const frow = custom.asObject ? {} : new Array(output.length);
                let inlineUsed;
                try {
                  let nullBitSet;
                  if (!lowerV13) {
                    nullBitSet = new serialize_1.BitSet(data.readBuffer(nullBitsLen, false));
                    data.readBuffer(4 - nullBitsLen & 3, false);
                  }
                  for (let column = 0, length = output.length; column < length; column++) {
                    item = output[column];
                    const key = custom.asObject ? fcols[column] : column;
                    if (!lowerV13 && nullBitSet.get(column)) {
                      Xsql.setCell(ftables ? Xsql.nestCell(frow, ftables[column]) : frow, key, applyTypeCast(cnx.options, item, null));
                      continue;
                    }
                    let value = item.decode(data, lowerV13, decodeOptions);
                    let pendingTextBlob = false;
                    if (item.type === const_1.default.SQL_BLOB && value !== null) {
                      const blobQuad = value;
                      let inline;
                      if (cnx._inlineBlobs && cnx._inlineBlobs.size) {
                        const inlineKey = blobQuad.high + ":" + blobQuad.low;
                        inline = cnx._inlineBlobs.get(inlineKey);
                        if (inline) {
                          (inlineUsed || (inlineUsed = [])).push(inlineKey);
                        }
                      }
                      if (item.subType === const_1.default.isc_blob_text && cnx.options.blobAsText) {
                        const textBlobFn = fetch_blob_async_transaction(statement, blobQuad, key, rowIndex, item, ftables && ftables[column], inline);
                        arrBlob.push(textBlobFn);
                        value = textBlobFn;
                        pendingTextBlob = true;
                      } else {
                        value = fetch_blob_async(statement, blobQuad, key, rowIndex, inline);
                      }
                    }
                    Xsql.setCell(ftables ? Xsql.nestCell(frow, ftables[column]) : frow, key, pendingTextBlob ? value : applyTypeCast(cnx.options, item, parseValueIfJson(value, cnx.options)));
                  }
                } catch (e) {
                  return suspend(checkpoint, "row", blobMark);
                }
                if (data.pos > data.buffer.length) {
                  return suspend(checkpoint, "row", blobMark);
                }
                if (inlineUsed) {
                  for (const k of inlineUsed) {
                    cnx._inlineBlobs.delete(k);
                  }
                }
                statement.connection.db.emit("row", frow, statement.nbrowsfetched, custom.asObject);
                frows.push(frow);
                statement.nbrowsfetched++;
                phase = "trailer";
              }
              checkpoint = data.pos;
              try {
                op = data.readInt();
                while (op === const_1.default.op_inline_blob) {
                  readInlineBlob(data, cnx);
                  op = data.readInt();
                }
                if (isOpFetch) {
                  if (op === const_1.default.op_response) {
                    return parseOpResponse(data, {}, cb, textOptions);
                  }
                  const fstatus = data.readInt();
                  data.fcount = data.readInt();
                  data.fstatus = fstatus;
                } else {
                  if (op === const_1.default.op_response) {
                    parseOpResponse(data, {}, void 0, textOptions);
                  }
                  data.fcount--;
                }
              } catch (e) {
                if (delivered) {
                  throw e;
                }
                return suspend(checkpoint, "trailer", arrBlob.length);
              }
              phase = "row";
            }
            if (sqlResponseTrailerPending) {
              op = data.readInt();
              if (op === const_1.default.op_response) {
                response = {};
                parseOpResponse(data, response, void 0, textOptions);
                if (response.status) {
                  return cb(null, response);
                }
              }
            }
            statement.connection.db.emit("result", frows, arrBlob);
            return cb(null, { data: frows, fetched: Boolean(!isOpFetch || data.fstatus === 100), arrBlob });
          }
          case const_1.default.op_accept:
          case const_1.default.op_cond_accept:
          case const_1.default.op_accept_data:
            let accept = {
              protocolVersion: data.readInt(),
              protocolArchitecture: data.readInt(),
              protocolMinimumType: data.readInt(),
              compress: false,
              pluginName: "",
              authData: "",
              sessionKey: ""
            };
            accept.compress = (accept.protocolMinimumType & const_1.default.pflag_compress) !== 0;
            accept.protocolMinimumType = accept.protocolMinimumType & const_1.default.ptype_mask;
            if (accept.protocolVersion < 0) {
              accept.protocolVersion = accept.protocolVersion & const_1.default.FB_PROTOCOL_MASK | const_1.default.FB_PROTOCOL_FLAG;
            }
            if (r === const_1.default.op_cond_accept || r === const_1.default.op_accept_data) {
              var d = new serialize_1.BlrReader(data.readArray());
              accept.pluginName = data.readString(const_1.default.DEFAULT_ENCODING);
              var is_authenticated = data.readInt();
              var keys = data.readArray();
              if (keys && keys.length) {
                accept.keys = keys;
              }
              if (is_authenticated === 0) {
                if (cnx._authPlugins && cnx._authPlugins.indexOf(accept.pluginName) === -1) {
                  var errRefused = authPluginRefused(accept.pluginName, cnx._authPlugins);
                  (0, callback_1.doError)(errRefused, callback);
                  return cb(errRefused);
                }
                if (cnx.options.pluginName && cnx.options.pluginName !== accept.pluginName) {
                  var errPlugin = new Error("Server don't accept plugin : " + cnx.options.pluginName + ", but support : " + accept.pluginName);
                  (0, callback_1.doError)(errPlugin, callback);
                  return cb(errPlugin);
                }
                if (const_1.default.AUTH_PLUGIN_SRP_LIST.indexOf(accept.pluginName) !== -1 && !cnx.clientKeys) {
                  var errPlugin = new Error("Server accepted plugin : " + accept.pluginName + ", but client did not initialize SRP keys");
                  (0, callback_1.doError)(errPlugin, callback);
                  return cb(errPlugin);
                }
                if (const_1.default.AUTH_PLUGIN_SRP_LIST.indexOf(accept.pluginName) !== -1) {
                  var crypto = {
                    Srp: "sha1",
                    Srp256: "sha256",
                    Srp384: "sha384",
                    Srp512: "sha512"
                  };
                  accept.srpAlgo = crypto[accept.pluginName];
                  if (!d.buffer) {
                    cnx._pendingAccept = accept;
                    cnx.sendOpContAuth(cnx.clientKeys.public.toString(16), const_1.default.DEFAULT_ENCODING, accept.pluginName);
                    return;
                  }
                  var saltLen = d.buffer.readUInt16LE(0);
                  if (saltLen > 32 * 2) {
                    console.log("salt to long");
                  }
                  if (d.buffer.length < saltLen + 4) {
                    var errBuf = new Error("Invalid buffer size for " + accept.pluginName + " login");
                    (0, callback_1.doError)(errBuf, callback);
                    return cb(errBuf);
                  }
                  var keyLen = d.buffer.readUInt16LE(saltLen + 2);
                  var keyStart = saltLen + 4;
                  cnx.serverKeys = {
                    salt: d.buffer.slice(2, saltLen + 2).toString("utf8"),
                    public: BigInt("0x" + d.buffer.slice(keyStart, keyStart + keyLen).toString("utf8")),
                    pluginName: accept.pluginName
                  };
                  if (process.env.FIREBIRD_DEBUG) {
                    console.log("--- DEBUG SRP Handshake ---");
                    console.log("salt:", cnx.serverKeys.salt);
                    console.log("server public key:", cnx.serverKeys.public.toString(16));
                    console.log("client public key:", cnx.clientKeys.public.toString(16));
                    console.log("hashAlgo:", accept.srpAlgo);
                  }
                  const _t1 = Date.now();
                  var proof = srp.clientProof(cnx.options.user.toUpperCase(), cnx.options.password, cnx.serverKeys.salt, cnx.clientKeys.public, cnx.serverKeys.public, cnx.clientKeys.private, accept.srpAlgo);
                  if (process.env.FIREBIRD_DEBUG) {
                    console.log("client proof M1:", proof.authData.toString(16));
                  }
                  if (process.env.FIREBIRD_DEBUG) {
                    console.log("[fb-debug] srp.clientProof(%s): %dms", accept.srpAlgo, Date.now() - _t1);
                  }
                  accept.authData = proof.authData.toString(16);
                  accept.sessionKey = proof.clientSessionKey;
                } else if (accept.pluginName === const_1.default.AUTH_PLUGIN_LEGACY) {
                  accept.authData = crypt.crypt(cnx.options.password, const_1.default.LEGACY_AUTH_SALT).substring(2);
                } else {
                  var errUnknownPlugin = new Error("Unknow auth plugin : " + accept.pluginName);
                  (0, callback_1.doError)(errUnknownPlugin, callback);
                  return cb(errUnknownPlugin);
                }
              } else {
                accept.authData = "";
                accept.sessionKey = "";
              }
            }
            if (accept.compress) {
              cnx._socket.enableCompression();
            }
            if (process.env.FIREBIRD_DEBUG) {
              console.log("[fb-debug] auth: %s received plugin=%s proto=%d t=%dms", r === const_1.default.op_cond_accept ? "op_cond_accept" : r === const_1.default.op_accept_data ? "op_accept_data" : "op_accept", accept.pluginName, accept.protocolVersion, cnx._authStartTime ? Date.now() - cnx._authStartTime : -1);
            }
            if (r === const_1.default.op_cond_accept && accept.authData) {
              cnx._pendingAccept = accept;
              if (process.env.FIREBIRD_DEBUG) {
                console.log("[fb-debug] auth: sending op_cont_auth plugin=%s t=%dms", accept.pluginName, cnx._authStartTime ? Date.now() - cnx._authStartTime : -1);
              }
              cnx.sendOpContAuth(accept.authData, const_1.default.DEFAULT_ENCODING, accept.pluginName);
              return;
            }
            return cb(void 0, accept);
          case const_1.default.op_cont_auth:
            var d = new serialize_1.BlrReader(data.readArray());
            var pluginName = data.readString(const_1.default.DEFAULT_ENCODING);
            if (cnx._authPlugins && pluginName && cnx._authPlugins.indexOf(pluginName) === -1) {
              var errContRefused = authPluginRefused(pluginName, cnx._authPlugins);
              (0, callback_1.doError)(errContRefused, callback);
              return cb(errContRefused);
            }
            data.readString(const_1.default.DEFAULT_ENCODING);
            var pkey = data.readArray();
            if (pkey && pkey.length && cnx._pendingAccept) {
              cnx._pendingAccept.keys = pkey;
            }
            if (process.env.FIREBIRD_DEBUG) {
              console.log("[fb-debug] auth: op_cont_auth received plugin=%s pendingAccept=%s t=%dms", pluginName, cnx._pendingAccept ? cnx._pendingAccept.pluginName : "none", cnx._authStartTime ? Date.now() - cnx._authStartTime : -1);
            }
            if (cnx._pendingAccept && (cnx._pendingAccept.pluginName === pluginName || const_1.default.AUTH_PLUGIN_SRP_LIST.indexOf(pluginName) !== -1)) {
              if (cnx._pendingAccept.pluginName !== pluginName) {
                cnx._pendingAccept.pluginName = pluginName;
              }
              if (!cnx.serverKeys || cnx.serverKeys.pluginName !== pluginName) {
                if (!d.buffer || d.buffer.length === 0) {
                  if (!cnx.clientKeys) {
                    cnx.clientKeys = srp.clientSeed();
                  }
                  cnx.serverKeys = void 0;
                  if (process.env.FIREBIRD_DEBUG) {
                    console.log("[fb-debug] auth: server switched to %s, sending client public key t=%dms", pluginName, cnx._authStartTime ? Date.now() - cnx._authStartTime : -1);
                  }
                  cnx.sendOpContAuth(cnx.clientKeys.public.toString(16), const_1.default.DEFAULT_ENCODING, pluginName);
                  return;
                }
                if (d.buffer.length < 4) {
                  var errShort = new Error("Invalid buffer size for " + pluginName + " login");
                  (0, callback_1.doError)(errShort, callback);
                  return cb(errShort);
                }
                var saltLen = d.buffer.readUInt16LE(0);
                if (saltLen > 32 * 2) {
                  console.log("salt to long");
                }
                if (d.buffer.length < saltLen + 4) {
                  var errBuf = new Error("Invalid buffer size for " + pluginName + " login");
                  (0, callback_1.doError)(errBuf, callback);
                  return cb(errBuf);
                }
                var keyLen = d.buffer.readUInt16LE(saltLen + 2);
                var keyStart = saltLen + 4;
                cnx.serverKeys = {
                  salt: d.buffer.slice(2, saltLen + 2).toString("utf8"),
                  public: BigInt("0x" + d.buffer.slice(keyStart, keyStart + keyLen).toString("utf8")),
                  pluginName
                };
                var crypto = {
                  Srp: "sha1",
                  Srp256: "sha256",
                  Srp384: "sha384",
                  Srp512: "sha512"
                };
                var srpAlgo = crypto[pluginName];
                if (process.env.FIREBIRD_DEBUG) {
                  console.log("--- DEBUG SRP Handshake ---");
                  console.log("salt:", cnx.serverKeys.salt);
                  console.log("server public key:", cnx.serverKeys.public.toString(16));
                  console.log("client public key:", cnx.clientKeys.public.toString(16));
                  console.log("hashAlgo:", srpAlgo);
                }
                const _t1 = Date.now();
                var proof = srp.clientProof(cnx.options.user.toUpperCase(), cnx.options.password, cnx.serverKeys.salt, cnx.clientKeys.public, cnx.serverKeys.public, cnx.clientKeys.private, srpAlgo);
                if (process.env.FIREBIRD_DEBUG) {
                  console.log("[fb-debug] srp.clientProof(%s): %dms", srpAlgo, Date.now() - _t1);
                }
                cnx._pendingAccept.authData = proof.authData.toString(16);
                cnx._pendingAccept.sessionKey = proof.clientSessionKey;
                cnx.sendOpContAuth(cnx._pendingAccept.authData, const_1.default.DEFAULT_ENCODING, pluginName);
                return;
              } else {
                if (process.env.FIREBIRD_DEBUG) {
                  console.log("[fb-debug] auth: server SRP proof (M2) received, waiting for op_accept t=%dms", cnx._authStartTime ? Date.now() - cnx._authStartTime : -1);
                }
                return;
              }
            }
            if (cnx._pendingAccept && pluginName === const_1.default.AUTH_PLUGIN_LEGACY) {
              if (process.env.FIREBIRD_DEBUG) {
                console.log("[fb-debug] auth: SRP+Legacy_Auth chained-auth (proto %d), sending Legacy_Auth credentials t=%dms", cnx._pendingAccept.protocolVersion, cnx._authStartTime ? Date.now() - cnx._authStartTime : -1);
              }
              var legacyAuthData = crypt.crypt(cnx.options.password, const_1.default.LEGACY_AUTH_SALT).substring(2);
              cnx.sendOpContAuth(legacyAuthData, const_1.default.DEFAULT_ENCODING, pluginName);
              return;
            }
            if (!cnx.options.pluginName) {
              if (cnx.accept && cnx.accept.pluginName === pluginName) {
                var errUnablePlugin = new Error("Unable to connect with plugin " + cnx.accept.pluginName);
                (0, callback_1.doError)(errUnablePlugin, callback);
                return cb(errUnablePlugin);
              }
              if (pluginName === const_1.default.AUTH_PLUGIN_LEGACY) {
                cnx.accept.pluginName = pluginName;
                cnx.accept.authData = crypt.crypt(cnx.options.password, const_1.default.LEGACY_AUTH_SALT).substring(2);
                cnx.sendOpContAuth(cnx.accept.authData, const_1.default.DEFAULT_ENCODING, pluginName);
                return { error: new Error("login") };
              }
            }
            if (process.env.FIREBIRD_DEBUG) {
              console.warn("[fb-debug] auth: op_cont_auth unhandled plugin=%s pendingAccept=%s options.plugin=%s t=%dms", pluginName, cnx._pendingAccept ? cnx._pendingAccept.pluginName : "none", cnx.options.pluginName || "none", cnx._authStartTime ? Date.now() - cnx._authStartTime : -1);
            }
            var errUnhandledContAuth = new Error("Unhandled server op_cont_auth for plugin: " + pluginName);
            (0, callback_1.doError)(errUnhandledContAuth, callback);
            return cb(errUnhandledContAuth);
          case const_1.default.op_crypt_key_callback:
            var serverPluginData = data.readArray();
            data.readInt();
            var clientPluginData = parseDbCryptConfig(cnx.options.dbCryptConfig);
            var responseBlr = new serialize_1.BlrWriter(clientPluginData.length + 4);
            responseBlr.addBytes(clientPluginData);
            cnx.sendOpCryptKeyCallback(responseBlr);
            return;
          case const_1.default.op_event:
            {
              const evtDb = data.readInt();
              data.readArray();
              data.readInt64();
              const evtRid = data.readInt();
              if (process.env.FIREBIRD_DEBUG) {
                console.log("[fb-debug] op_event on main connection: db=%d rid=%d (consumed, not queued)", evtDb, evtRid);
              }
            }
            return cb(null, { _isOpEvent: true });
          case const_1.default.op_response_piggyback:
            parseOpResponse(data, {}, function(err) {
              if (process.env.FIREBIRD_DEBUG) {
                if (err) {
                  console.warn("[fb-debug] op_response_piggyback parse error:", err.message);
                } else {
                  console.log("[fb-debug] op_response_piggyback consumed (unsolicited Firebird 5 cleanup)");
                }
              }
            }, textOptions);
            return cb(null, { _isOpEvent: true });
          default:
            if (process.env.FIREBIRD_DEBUG) {
              console.warn("[fb-debug] unknown opcode=%d at pos=%d buflen=%d queue=%d", r, data.pos, data.buffer.length, cnx && cnx._queue ? cnx._queue.length : 0);
            }
            return cb(new Error("Unexpected:" + r));
        }
      } catch (err) {
        if (process.env.FIREBIRD_DEBUG) {
          console.warn("[fb-debug] decodeResponse exception: %s (RangeError=%s) pos=%d buflen=%d", err.message, err instanceof RangeError, data.pos, data.buffer.length);
        }
        if (err instanceof RangeError && !delivered) {
          return cb(err);
        }
        throw err;
      }
    }
    var EMPTY_STATUS_BUFFER = Buffer.alloc(0);
    var INT64_MIN = -(2n ** 63n);
    var INT64_MAX = 2n ** 63n - 1n;
    function readStatusString(data, options) {
      const state = Xsql.resolveTextState(options);
      return state.codec ? state.codec.decode(data.readArray() || EMPTY_STATUS_BUFFER) : data.readString(state.enc);
    }
    function readStatusVector(data, options) {
      var result = { status: [] };
      var item = { gdscode: 0 };
      while (true) {
        var op = data.readInt();
        switch (op) {
          case const_1.default.isc_arg_end:
            return result;
          case const_1.default.isc_arg_gds:
            var num = data.readInt();
            if (!num) {
              break;
            }
            item = { gdscode: num };
            result.status.push(item);
            break;
          case const_1.default.isc_arg_string:
          case const_1.default.isc_arg_interpreted:
          case const_1.default.isc_arg_sql_state:
            var str = readStatusString(data, options);
            (item.params = item.params || []).push(str);
            break;
          case const_1.default.isc_arg_number:
            var n = data.readInt();
            (item.params = item.params || []).push(n);
            if (item.gdscode === const_1.default.isc_sqlerr) {
              result.sqlcode = n;
            }
            break;
          case const_1.default.isc_arg_warning:
            var wnum = data.readInt();
            item = { gdscode: wnum };
            if (wnum) {
              (result.warnings = result.warnings || []).push(item);
            }
            break;
          default:
            throw new Error("Unexpected status vector item: " + op);
        }
      }
    }
    function parseOpResponse(data, response, cb, options) {
      var handle = data.readInt();
      if (!response.handle) {
        response.handle = handle;
      }
      var oid = data.readQuad();
      if (oid.low || oid.high) {
        response.oid = oid;
      }
      var buf = data.readArray();
      if (buf) {
        response.buffer = buf;
      }
      var num, op, item = { gdscode: 0 };
      while (true) {
        op = data.readInt();
        switch (op) {
          case const_1.default.isc_arg_end:
            return cb ? cb(void 0, response) : response;
          case const_1.default.isc_arg_gds:
            num = data.readInt();
            if (!num) {
              break;
            }
            item = { gdscode: num };
            if (response.status) {
              response.status.push(item);
            } else {
              response.status = [item];
            }
            break;
          case const_1.default.isc_arg_string:
          case const_1.default.isc_arg_interpreted:
          case const_1.default.isc_arg_sql_state:
            var str = readStatusString(data, options);
            if (item.params) {
              item.params.push(str);
            } else {
              item.params = [str];
            }
            break;
          case const_1.default.isc_arg_number:
            num = data.readInt();
            if (item.params) {
              item.params.push(num);
            } else {
              item.params = [num];
            }
            if (item.gdscode === const_1.default.isc_sqlerr) {
              response.sqlcode = num;
            }
            break;
          case const_1.default.isc_arg_warning:
            num = data.readInt();
            item = { gdscode: num };
            if (num) {
              (response.warnings = response.warnings || []).push(item);
            }
            break;
          default:
            if (cb) {
              return cb(new Error("Unexpected: " + op));
            }
            throw new Error("Unexpected: " + op);
        }
      }
    }
    function parseInfoBytes(buffer, item) {
      if (!buffer)
        return [];
      var pos = 0;
      while (pos < buffer.length) {
        var code = buffer[pos++];
        if (code === const_1.default.isc_info_end || code === const_1.default.isc_info_truncated || pos + 2 > buffer.length)
          break;
        var len = buffer.readUInt16LE(pos);
        pos += 2;
        if (code === item)
          return Array.from(buffer.subarray(pos, pos + len));
        pos += len;
      }
      return [];
    }
    function buildTruncatedDescribeRequest(section, startIndex, withSchema) {
      const startLo = startIndex & 255;
      const startHi = startIndex >> 8 & 255;
      const bindBlock = [
        const_1.default.isc_info_sql_bind,
        const_1.default.isc_info_sql_describe_vars,
        const_1.default.isc_info_sql_sqlda_seq,
        const_1.default.isc_info_sql_type,
        const_1.default.isc_info_sql_sub_type,
        const_1.default.isc_info_sql_scale,
        const_1.default.isc_info_sql_length
      ];
      if (withSchema) {
        bindBlock.push(const_1.default.isc_info_sql_field);
      }
      bindBlock.push(const_1.default.isc_info_sql_describe_end);
      if (section === const_1.default.isc_info_sql_select) {
        const selectBlock = [
          const_1.default.isc_info_sql_sqlda_start,
          2,
          startLo,
          startHi,
          const_1.default.isc_info_sql_select,
          const_1.default.isc_info_sql_describe_vars,
          const_1.default.isc_info_sql_sqlda_seq,
          const_1.default.isc_info_sql_type,
          const_1.default.isc_info_sql_sub_type,
          const_1.default.isc_info_sql_scale,
          const_1.default.isc_info_sql_length,
          const_1.default.isc_info_sql_field,
          const_1.default.isc_info_sql_relation
        ];
        if (withSchema) {
          selectBlock.push(const_1.default.isc_info_sql_relation_schema);
        }
        selectBlock.push(const_1.default.isc_info_sql_relation_alias, const_1.default.isc_info_sql_alias, const_1.default.isc_info_sql_describe_end);
        return selectBlock.concat(bindBlock);
      }
      return [
        const_1.default.isc_info_sql_sqlda_start,
        2,
        startLo,
        startHi
      ].concat(bindBlock);
    }
    function describe(buff, statement) {
      var br = new serialize_1.BlrReader(buff);
      var parameters = null;
      var currentSection = 0;
      var type, param = null;
      while (br.pos < br.buffer.length) {
        switch (br.readByteCode()) {
          case const_1.default.isc_info_sql_stmt_type:
            statement.type = br.readInt();
            break;
          case const_1.default.isc_info_sql_get_plan:
            statement.plan = br.readString(const_1.default.DEFAULT_ENCODING);
            break;
          case const_1.default.isc_info_sql_select:
            currentSection = const_1.default.isc_info_sql_select;
            parameters = statement.output = statement.output || [];
            break;
          case const_1.default.isc_info_sql_bind:
            currentSection = const_1.default.isc_info_sql_bind;
            parameters = statement.input = statement.input || [];
            break;
          case const_1.default.isc_info_sql_num_variables:
            br.readInt();
            break;
          case const_1.default.isc_info_sql_describe_vars:
            if (!parameters) {
              return null;
            }
            br.readInt();
            var finishDescribe = false;
            var num = 0;
            var inVar = false;
            param = null;
            while (!finishDescribe && br.pos < br.buffer.length) {
              switch (br.readByteCode()) {
                case const_1.default.isc_info_sql_describe_end:
                  inVar = false;
                  param = null;
                  break;
                case const_1.default.isc_info_sql_sqlda_seq:
                  num = br.readInt();
                  inVar = true;
                  break;
                case const_1.default.isc_info_sql_type:
                  type = br.readInt();
                  switch (type & ~1) {
                    case const_1.default.SQL_VARYING:
                      param = new Xsql.SQLVarString();
                      break;
                    case const_1.default.SQL_NULL:
                      param = new Xsql.SQLVarNull();
                      break;
                    case const_1.default.SQL_TEXT:
                      param = new Xsql.SQLVarText();
                      break;
                    case const_1.default.SQL_DOUBLE:
                      param = new Xsql.SQLVarDouble();
                      break;
                    case const_1.default.SQL_FLOAT:
                    case const_1.default.SQL_D_FLOAT:
                      param = new Xsql.SQLVarFloat();
                      break;
                    case const_1.default.SQL_TYPE_DATE:
                      param = new Xsql.SQLVarDate();
                      break;
                    case const_1.default.SQL_TYPE_TIME:
                      param = new Xsql.SQLVarTime();
                      break;
                    case const_1.default.SQL_TIMESTAMP:
                      param = new Xsql.SQLVarTimeStamp();
                      break;
                    case const_1.default.SQL_TIME_TZ:
                      param = new Xsql.SQLVarTimeTz();
                      break;
                    case const_1.default.SQL_TIME_TZ_EX:
                      param = new Xsql.SQLVarTimeTzEx();
                      break;
                    case const_1.default.SQL_TIMESTAMP_TZ:
                      param = new Xsql.SQLVarTimeStampTz();
                      break;
                    case const_1.default.SQL_TIMESTAMP_TZ_EX:
                      param = new Xsql.SQLVarTimeStampTzEx();
                      break;
                    case const_1.default.SQL_BLOB:
                      param = new Xsql.SQLVarBlob();
                      break;
                    case const_1.default.SQL_ARRAY:
                      param = new Xsql.SQLVarArray();
                      break;
                    case const_1.default.SQL_QUAD:
                      param = new Xsql.SQLVarQuad();
                      break;
                    case const_1.default.SQL_LONG:
                      param = new Xsql.SQLVarInt();
                      break;
                    case const_1.default.SQL_SHORT:
                      param = new Xsql.SQLVarShort();
                      break;
                    case const_1.default.SQL_INT64:
                      param = new Xsql.SQLVarInt64();
                      break;
                    case const_1.default.SQL_INT128:
                      param = new Xsql.SQLVarInt128();
                      break;
                    case const_1.default.SQL_DEC16:
                      param = new Xsql.SQLVarDecFloat16();
                      break;
                    case const_1.default.SQL_DEC34:
                      param = new Xsql.SQLVarDecFloat34();
                      break;
                    case const_1.default.SQL_BOOLEAN:
                      param = new Xsql.SQLVarBoolean();
                      break;
                    default:
                      throw new Error("Unexpected");
                  }
                  parameters[num - 1] = param;
                  param.type = type;
                  param.nullable = Boolean(param.type & 1);
                  param.type &= ~1;
                  break;
                case const_1.default.isc_info_sql_sub_type:
                  param.subType = br.readInt();
                  break;
                case const_1.default.isc_info_sql_scale:
                  param.scale = br.readInt();
                  break;
                case const_1.default.isc_info_sql_length:
                  param.length = br.readInt();
                  break;
                case const_1.default.isc_info_sql_null_ind:
                  param.nullable = Boolean(br.readInt());
                  break;
                case const_1.default.isc_info_sql_field:
                  param.field = br.readString(const_1.default.DEFAULT_ENCODING);
                  break;
                case const_1.default.isc_info_sql_relation:
                  param.relation = br.readString(const_1.default.DEFAULT_ENCODING);
                  break;
                case const_1.default.isc_info_sql_relation_schema:
                  param.relationSchema = br.readString(const_1.default.DEFAULT_ENCODING);
                  break;
                case const_1.default.isc_info_sql_owner:
                  param.owner = br.readString(const_1.default.DEFAULT_ENCODING);
                  break;
                case const_1.default.isc_info_sql_alias:
                  param.alias = br.readString(const_1.default.DEFAULT_ENCODING);
                  break;
                case const_1.default.isc_info_sql_relation_alias:
                  param.relationAlias = br.readString(const_1.default.DEFAULT_ENCODING);
                  break;
                case const_1.default.isc_info_truncated:
                  if (inVar && param !== null && num > 0) {
                    parameters.length = num - 1;
                  }
                  return {
                    section: currentSection || const_1.default.isc_info_sql_select,
                    nextIndex: inVar ? num || 1 : num ? num + 1 : parameters.length + 1
                  };
                default:
                  finishDescribe = true;
                  br.pos--;
              }
            }
            break;
          case const_1.default.isc_info_truncated:
            return {
              section: currentSection || const_1.default.isc_info_sql_select,
              nextIndex: (parameters ? parameters.length : 0) + 1
            };
        }
      }
      function unpackCharSetCollation(params) {
        if (!params)
          return;
        for (let i = 0; i < params.length; i++) {
          const p = params[i];
          if (p && (p.type === const_1.default.SQL_TEXT || p.type === const_1.default.SQL_VARYING)) {
            if (p.subType !== void 0) {
              p.charSetId = p.subType & 255;
              p.collationId = p.subType >> 8;
            }
          }
        }
      }
      unpackCharSetCollation(statement.input);
      unpackCharSetCollation(statement.output);
      scaleOutputLengths(statement.output, statement.connection && statement.connection.options);
      return null;
    }
    function scaleOutputLengths(output, options) {
      if (!output || !output.length)
        return;
      const connWidth = Xsql.getFirebirdCharsetWidth(options && options.encoding);
      if (connWidth <= 1)
        return;
      for (let i = 0; i < output.length; i++) {
        const p = output[i];
        if (!p || p.type !== const_1.default.SQL_TEXT && p.type !== const_1.default.SQL_VARYING)
          continue;
        if (p.charSetId === void 0 || p.charSetId === 1)
          continue;
        if (p.nativeLength !== void 0)
          continue;
        const colWidth = (0, codepages_1.charsetWidthById)(p.charSetId);
        if (colWidth >= connWidth)
          continue;
        p.nativeLength = p.length;
        p.length = Math.min(Math.floor(p.length / colWidth) * connWidth, Math.floor(65535 / connWidth) * connWidth);
      }
    }
    function scaleBatchFixedPoint(value, meta, bits, column) {
      try {
        return Xsql.toScaledInteger(value, meta.scale, bits);
      } catch (err) {
        var message = err instanceof Error ? err.message : String(err);
        throw new Error("Invalid fixed-point batch value for column " + column + " (" + (meta.field || "?") + "): " + message);
      }
    }
    function validateBatchFixedPointRows(input, rows) {
      for (var i = 0; i < rows.length; i++) {
        for (var j = 0; j < input.length; j++) {
          var value = rows[i][j];
          if (value === null || value === void 0)
            continue;
          var bits = void 0;
          switch (input[j].type) {
            case const_1.default.SQL_SHORT:
              bits = 16;
              break;
            case const_1.default.SQL_LONG:
              bits = 32;
              break;
            case const_1.default.SQL_INT64:
              bits = 64;
              break;
            case const_1.default.SQL_INT128:
              bits = 128;
              break;
          }
          if (bits !== void 0) {
            scaleBatchFixedPoint(value, input[j], bits, j + 1);
          }
        }
      }
    }
    function temporalTarget(type) {
      switch (type) {
        case const_1.default.SQL_TYPE_DATE:
          return "DATE";
        case const_1.default.SQL_TYPE_TIME:
          return "TIME";
        case const_1.default.SQL_TIMESTAMP:
          return "TIMESTAMP";
        case const_1.default.SQL_TIME_TZ:
        case const_1.default.SQL_TIME_TZ_EX:
          return "TIME_TZ";
        case const_1.default.SQL_TIMESTAMP_TZ:
        case const_1.default.SQL_TIMESTAMP_TZ_EX:
          return "TIMESTAMP_TZ";
        default:
          return "OTHER";
      }
    }
    function temporalWallParts(value, kind) {
      var f = (0, temporal_1.wallFields)(value, kind);
      return {
        date: f.year !== void 0 ? Xsql.encodeFirebirdDate(f.year, f.month, f.day) : 40587,
        time: f.hour !== void 0 ? (f.hour * 3600 + f.minute * 60 + f.second) * 1e4 + f.ticks : 0
      };
    }
    function temporalParam(options, value, kind, type) {
      var target = temporalTarget(type);
      (0, temporal_1.checkTemporalTarget)(kind, target);
      switch (target) {
        case "DATE":
        case "TIME":
        case "TIMESTAMP":
          return new Xsql.SQLParamDate(temporalWallParts(value, kind));
        case "TIME_TZ":
          if (kind === "Instant")
            return new Xsql.SQLParamTimeTz((0, temporal_1.utcParts)(value));
          return textParam(options, (0, temporal_1.temporalText)(value, kind, target));
        case "TIMESTAMP_TZ":
          if (kind === "Instant")
            return new Xsql.SQLParamTimeStampTz((0, temporal_1.utcParts)(value));
          return textParam(options, (0, temporal_1.temporalText)(value, kind, target));
        default:
          return textParam(options, (0, temporal_1.temporalText)(value, kind, target));
      }
    }
    function buildBatchEncoders(input, options) {
      var encoders = [];
      var offset = 0;
      var align = function(a) {
        offset = offset + a - 1 & ~(a - 1);
      };
      var jsonAsObject = options && options.jsonAsObject;
      var toText = function(v) {
        if (typeof v === "string")
          return v;
        if (v instanceof Date)
          return v.toString();
        if ((0, temporal_1.isTemporalObject)(v))
          return String(v);
        if (typeof v === "object" && v !== null && !Buffer.isBuffer(v))
          return jsonAsObject ? JSON.stringify(v) : v.toString();
        return String(v);
      };
      var toBytes = function(v, meta2, column2) {
        var b = Buffer.isBuffer(v) ? v : Xsql.encodeConnectionText(options, toText(v));
        if (b.length > meta2.length) {
          throw new Error("Batch value for column " + column2 + " is " + b.length + " bytes but the column accepts at most " + meta2.length + " (" + (meta2.field || "?") + ")");
        }
        return b;
      };
      var toDateParts = function(v, target) {
        var kind = (0, temporal_1.temporalKind)(v);
        if (kind) {
          (0, temporal_1.checkTemporalTarget)(kind, target);
          return temporalWallParts(v, kind);
        }
        if (v instanceof Date || typeof v === "string" || typeof v === "number") {
          return Xsql.parseDateTimeParts(v);
        }
        return Xsql.parseDateTimeParts(String(v));
      };
      var toUtcTzParts = function(v, target) {
        var kind = (0, temporal_1.temporalKind)(v);
        if (kind) {
          (0, temporal_1.checkTemporalTarget)(kind, target);
          if (kind === "Instant" || kind === "ZonedDateTime")
            return (0, temporal_1.utcParts)(v);
          throw new TypeError("Temporal." + kind + " cannot be sent as a " + target.replace("_TZ", " WITH TIME ZONE") + " batch parameter: use a ZonedDateTime or an Instant");
        }
        return Xsql.encodeUtcDateTimeParts(toUtcTzDate(v));
      };
      var toUtcTzDate = function(v) {
        if (v instanceof Date)
          return v;
        if (typeof v === "number")
          return new Date(v);
        if (typeof v === "string") {
          var trimmed = v.trim();
          var fbUtc = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s*(?:UTC|GMT|Etc\/UTC|Etc\/GMT)$/i.exec(trimmed);
          if (fbUtc)
            return /* @__PURE__ */ new Date(fbUtc[1] + "T" + fbUtc[2] + "Z");
          var fbOff = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s*([+-]\d{2}:\d{2})$/.exec(trimmed);
          if (fbOff)
            return /* @__PURE__ */ new Date(fbOff[1] + "T" + fbOff[2] + fbOff[3]);
          var timeUtc = /^(\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s*(?:UTC|GMT|Etc\/UTC|Etc\/GMT|Z)$/i.exec(trimmed);
          if (timeUtc)
            return /* @__PURE__ */ new Date("1970-01-01T" + timeUtc[1] + "Z");
          var timeOff = /^(\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s*([+-]\d{2}:\d{2})$/.exec(trimmed);
          if (timeOff)
            return /* @__PURE__ */ new Date("1970-01-01T" + timeOff[1] + timeOff[2]);
          var parsed = new Date(trimmed);
          if (!Number.isNaN(parsed.getTime()))
            return parsed;
          return (0, utils_1.parseDate)(trimmed);
        }
        return new Date(String(v));
      };
      for (var j = 0; j < input.length; j++) {
        var meta = input[j];
        var column = j + 1;
        switch (meta.type) {
          case const_1.default.SQL_TEXT:
            encoders.push(/* @__PURE__ */ (function(m, col) {
              return function(msg, v) {
                var b = toBytes(v, m, col);
                if (b.length < m.length) {
                  b = Buffer.concat([b, Buffer.alloc(m.length - b.length, 32)]);
                }
                msg.addParamBuffer(b);
              };
            })(meta, column));
            offset += meta.length;
            break;
          case const_1.default.SQL_VARYING:
          case const_1.default.SQL_NULL:
            encoders.push(/* @__PURE__ */ (function(m, col) {
              return function(msg, v) {
                var b = toBytes(v, m, col);
                msg.addInt(b.length);
                msg.addParamBuffer(b);
              };
            })(meta, column));
            align(2);
            offset += 2 + meta.length;
            break;
          case const_1.default.SQL_SHORT:
            encoders.push(/* @__PURE__ */ (function(m, col) {
              return function(msg, v) {
                msg.addInt(Number(scaleBatchFixedPoint(v, m, 16, col)));
              };
            })(meta, column));
            align(2);
            offset += 2;
            break;
          case const_1.default.SQL_LONG:
            encoders.push(/* @__PURE__ */ (function(m, col) {
              return function(msg, v) {
                msg.addInt(Number(scaleBatchFixedPoint(v, m, 32, col)));
              };
            })(meta, column));
            align(4);
            offset += 4;
            break;
          case const_1.default.SQL_INT64:
            encoders.push(/* @__PURE__ */ (function(m, col) {
              return function(msg, v) {
                msg.addInt64(scaleBatchFixedPoint(v, m, 64, col));
              };
            })(meta, column));
            align(8);
            offset += 8;
            break;
          case const_1.default.SQL_INT128:
            encoders.push(/* @__PURE__ */ (function(m, col) {
              return function(msg, v) {
                msg.addInt128(scaleBatchFixedPoint(v, m, 128, col));
              };
            })(meta, column));
            align(8);
            offset += 16;
            break;
          case const_1.default.SQL_FLOAT:
          case const_1.default.SQL_D_FLOAT:
            encoders.push(function(msg, v) {
              msg.addFloat(Number(v));
            });
            align(4);
            offset += 4;
            break;
          case const_1.default.SQL_DOUBLE:
            encoders.push(function(msg, v) {
              msg.addDouble(Number(v));
            });
            align(8);
            offset += 8;
            break;
          case const_1.default.SQL_DEC16:
            encoders.push(function(msg, v) {
              msg.addDecFloat16(v);
            });
            align(8);
            offset += 8;
            break;
          case const_1.default.SQL_DEC34:
            encoders.push(function(msg, v) {
              msg.addDecFloat34(v);
            });
            align(8);
            offset += 16;
            break;
          case const_1.default.SQL_BOOLEAN:
            encoders.push(function(msg, v) {
              msg.addBuffer(Buffer.from([v ? 1 : 0]));
              msg.addAlignment(1);
            });
            offset += 1;
            break;
          case const_1.default.SQL_TIMESTAMP:
            encoders.push(function(msg, v) {
              var parts = toDateParts(v, "TIMESTAMP");
              msg.addInt(parts.date);
              msg.addUInt(parts.time);
            });
            align(4);
            offset += 8;
            break;
          case const_1.default.SQL_TYPE_DATE:
            encoders.push(function(msg, v) {
              msg.addInt(toDateParts(v, "DATE").date);
            });
            align(4);
            offset += 4;
            break;
          case const_1.default.SQL_TYPE_TIME:
            encoders.push(function(msg, v) {
              msg.addUInt(toDateParts(v, "TIME").time);
            });
            align(4);
            offset += 4;
            break;
          case const_1.default.SQL_TIMESTAMP_TZ:
            encoders.push(function(msg, v) {
              var parts = toUtcTzParts(v, "TIMESTAMP_TZ");
              msg.addInt(parts.date);
              msg.addUInt(parts.time);
              msg.addInt(Xsql.UTC_TIME_ZONE_WIRE);
            });
            align(4);
            offset += meta.length || 12;
            break;
          case const_1.default.SQL_TIMESTAMP_TZ_EX:
            encoders.push(function(msg, v) {
              var parts = toUtcTzParts(v, "TIMESTAMP_TZ");
              msg.addInt(parts.date);
              msg.addUInt(parts.time);
              msg.addInt(Xsql.UTC_TIME_ZONE_WIRE);
              msg.addInt(0);
            });
            align(4);
            offset += meta.length || 16;
            break;
          case const_1.default.SQL_TIME_TZ:
            encoders.push(function(msg, v) {
              var parts = toUtcTzParts(v, "TIME_TZ");
              msg.addUInt(parts.time);
              msg.addInt(Xsql.UTC_TIME_ZONE_WIRE);
            });
            align(4);
            offset += meta.length || 8;
            break;
          case const_1.default.SQL_TIME_TZ_EX:
            encoders.push(function(msg, v) {
              var parts = toUtcTzParts(v, "TIME_TZ");
              msg.addUInt(parts.time);
              msg.addInt(Xsql.UTC_TIME_ZONE_WIRE);
              msg.addInt(0);
            });
            align(4);
            offset += meta.length || 12;
            break;
          case const_1.default.SQL_BLOB:
          case const_1.default.SQL_QUAD:
            encoders.push(/* @__PURE__ */ (function(col) {
              return function(msg, v) {
                var q = v;
                if (!q || typeof q.high !== "number" || typeof q.low !== "number") {
                  throw new Error("Batch value for BLOB column " + col + " must be a Buffer, string, object, or blob quad id");
                }
                msg.addInt(q.high);
                msg.addInt(q.low);
              };
            })(column));
            align(4);
            offset += 8;
            break;
          default:
            throw new Error("executeBatch does not support the type of parameter " + column + " yet (" + (meta.field || "?") + ", SQL type " + meta.type + ")");
        }
        align(2);
        offset += 2;
      }
      return { encoders, msglen: offset };
    }
    function buildBatchPb(options) {
      var parts = [const_1.default.BATCH_VERSION1];
      var addIntClumplet = function(tag, value) {
        parts.push(tag, 4, 0, 0, 0, value & 255, value >> 8 & 255, value >> 16 & 255, value >> 24 & 255);
      };
      addIntClumplet(const_1.default.BATCH_TAG_RECORD_COUNTS, 1);
      if (!options || options.multiError !== false) {
        addIntClumplet(const_1.default.BATCH_TAG_MULTIERROR, 1);
      }
      if (options && options.bufferSize) {
        addIntClumplet(const_1.default.BATCH_TAG_BUFFER_BYTES_SIZE, options.bufferSize);
      }
      if (options && options.detailedErrors !== void 0) {
        addIntClumplet(const_1.default.BATCH_TAG_DETAILED_ERRORS, options.detailedErrors);
      }
      return Buffer.from(parts);
    }
    function CalcBlr(blr, xsqlda, output = false) {
      blr.addBytes([const_1.default.blr_version5, const_1.default.blr_begin, const_1.default.blr_message, 0]);
      blr.addWord(xsqlda.length * 2);
      for (var i = 0, length = xsqlda.length; i < length; i++) {
        const item = xsqlda[i];
        if (output && item.calcOutputBlr) {
          item.calcOutputBlr(blr);
        } else {
          item.calcBlr(blr);
        }
        blr.addByte(const_1.default.blr_short);
        blr.addByte(0);
      }
      blr.addByte(const_1.default.blr_end);
      blr.addByte(const_1.default.blr_eoc);
    }
    function readInlineBlob(data, cnx) {
      data.readInt();
      const blobId = data.readQuad();
      data.readArray();
      const segments = data.readArray();
      if (data.pos > data.buffer.length) {
        throw new RangeError("Packet is not complete");
      }
      const blob = joinBlobSegments(segments);
      if (process.env.FIREBIRD_DEBUG) {
        console.log("[fb-debug] op_inline_blob: blob=%d:%d bytes=%s", blobId.high, blobId.low, blob ? blob.length : "malformed");
      }
      if (!blob) {
        return;
      }
      if (!cnx._inlineBlobs) {
        cnx._inlineBlobs = /* @__PURE__ */ new Map();
      }
      cnx._inlineBlobs.set(blobId.high + ":" + blobId.low, blob);
    }
    function joinBlobSegments(buffer) {
      if (!buffer || !buffer.length) {
        return Buffer.alloc(0);
      }
      const parts = [];
      let pos = 0;
      while (pos + 2 <= buffer.length) {
        const len = buffer.readUInt16LE(pos);
        pos += 2;
        if (pos + len > buffer.length) {
          break;
        }
        parts.push(buffer.subarray(pos, pos + len));
        pos += len;
      }
      if (pos !== buffer.length) {
        return void 0;
      }
      return parts.length === 1 ? Buffer.from(parts[0]) : Buffer.concat(parts);
    }
    function fetch_blob_async_transaction(statement, id, column, row, meta, table, inline) {
      const infoValue = { row, column, value: "", meta, table };
      const chunks = [];
      return (transactionArg) => {
        if (inline) {
          infoValue.value = Xsql.decodeConnectionText(statement.connection.options, inline);
          return Promise.resolve(infoValue);
        }
        const singleTransaction = transactionArg === void 0;
        let promiseTransaction;
        if (singleTransaction) {
          promiseTransaction = new Promise((resolve, reject) => {
            statement.connection.startTransaction(const_1.default.ISOLATION_READ_UNCOMMITTED, (err, transaction) => {
              if (err) {
                return reject(err);
              }
              resolve(transaction);
            });
          });
        } else {
          promiseTransaction = Promise.resolve(transactionArg);
        }
        return promiseTransaction.then((transaction) => {
          return new Promise((resolve, reject) => {
            statement.connection._pending.push("openBlob");
            statement.connection.openBlob(id, transaction, (err, blob) => {
              if (err) {
                reject(err);
                return;
              }
              const read = () => {
                statement.connection.getSegment(blob, (err2, ret) => {
                  if (err2) {
                    if (singleTransaction) {
                      transaction.rollback(() => reject(err2));
                    } else {
                      reject(err2);
                    }
                    return;
                  }
                  if (ret && ret.buffer) {
                    const blr = new serialize_1.BlrReader(ret.buffer);
                    chunks.push(blr.readSegment());
                  }
                  if (!ret || ret.handle !== 2) {
                    read();
                    return;
                  }
                  infoValue.value = Xsql.decodeConnectionText(statement.connection.options, Buffer.concat(chunks));
                  statement.connection.closeBlob(blob);
                  if (singleTransaction) {
                    transaction.commit((err3) => {
                      if (err3) {
                        reject(err3);
                      } else {
                        resolve(infoValue);
                      }
                    });
                  } else {
                    resolve(infoValue);
                  }
                });
              };
              read();
            });
          });
        });
      };
    }
    function fetch_blob_async(statement, id, name, row, inline) {
      const cbTransaction = (transaction, close, callback) => {
        statement.connection._pending.push("openBlob");
        statement.connection.openBlob(id, transaction, (err, blob) => {
          let e = Object.assign(new events_1.default.EventEmitter(), {
            pipe: (stream) => {
              e.on("data", (chunk) => {
                stream.write(chunk);
              });
              e.on("end", () => {
                stream.end();
              });
            }
          });
          if (err) {
            return callback(err, name, e, row);
          }
          const read = () => {
            statement.connection.getSegment(blob, (err2, ret) => {
              if (err2) {
                transaction.rollback(() => {
                  if (e)
                    e.emit("error", err2);
                });
                return;
              }
              if (ret && ret.buffer) {
                const blr = new serialize_1.BlrReader(ret.buffer);
                const data = blr.readSegment();
                if (e)
                  e.emit("data", data);
              }
              if (!ret || ret.handle !== 2) {
                read();
                return;
              }
              statement.connection.closeBlob(blob);
              if (close) {
                transaction.commit((err3) => {
                  if (err3) {
                    if (e)
                      e.emit("error", err3);
                  } else {
                    if (e)
                      e.emit("end");
                  }
                  e = null;
                });
              } else {
                if (e)
                  e.emit("end");
                e = null;
              }
            });
          };
          callback(err, name, e, row);
          read();
        });
      };
      return (transaction, callback) => {
        const singleTransaction = callback === void 0;
        const actualCallback = singleTransaction ? transaction : callback;
        if (inline) {
          const data = inline;
          const e = Object.assign(new events_1.default.EventEmitter(), {
            pipe: (stream) => {
              e.on("data", (chunk) => {
                stream.write(chunk);
              });
              e.on("end", () => {
                stream.end();
              });
            }
          });
          actualCallback(null, name, e, row);
          setImmediate(() => {
            if (data) {
              e.emit("data", data);
            }
            e.emit("end");
          });
          return;
        }
        if (singleTransaction) {
          statement.connection.startTransaction(const_1.default.ISOLATION_READ_UNCOMMITTED, (err, startedTx) => {
            if (err) {
              actualCallback(err);
              return;
            }
            cbTransaction(startedTx, singleTransaction, actualCallback);
          });
        } else {
          cbTransaction(transaction, singleTransaction, actualCallback);
        }
      };
    }
    function resolveFetchSize(statement, options) {
      const size = Number(statement.options?.fetchSize ?? options?.fetchSize);
      if (Number.isInteger(size) && size > 0) {
        return Math.min(size, const_1.default.MAX_FETCHSIZE);
      }
      return const_1.default.DEFAULT_FETCHSIZE;
    }
    function doSynchronousLoop(data, processData, done) {
      if (!data || !data.length) {
        done();
        return;
      }
      let index = 0;
      let finished = false;
      const run = () => {
        while (index < data.length) {
          let called = false;
          let inCall = true;
          let advanced = false;
          const next = (err) => {
            if (called || finished) {
              return;
            }
            called = true;
            if (err) {
              finished = true;
              done(err);
              return;
            }
            index++;
            if (inCall) {
              advanced = true;
              return;
            }
            run();
          };
          try {
            processData(data[index], index, next);
          } finally {
            inCall = false;
          }
          if (!advanced) {
            return;
          }
        }
        finished = true;
        done();
      };
      run();
    }
    function executeStreamRow(custom, row, index, output, next) {
      let done = false;
      const finish = (err) => {
        if (done) {
          return;
        }
        done = true;
        next(err);
      };
      try {
        const ret = custom.on(row, index, output, finish);
        if (custom.on.length < 4) {
          if (ret && typeof ret.then === "function") {
            ret.then(() => finish(), finish);
          } else {
            finish();
          }
        } else if (ret && typeof ret.then === "function") {
          ret.then(void 0, finish);
        }
      } catch (err) {
        finish(err);
      }
    }
    function bufferReader(buffer, max, writer, cb, beg, end) {
      if (!beg)
        beg = 0;
      if (!end)
        end = max;
      if (end >= buffer.length)
        end = void 0;
      var b = buffer.slice(beg, end);
      writer(b, function() {
        if (end === void 0) {
          cb();
          return;
        }
        bufferReader(buffer, max, writer, cb, beg + max, end + max);
      });
    }
    function parseDbCryptConfig(config) {
      if (!config) {
        return Buffer.alloc(0);
      }
      if (config.startsWith("base64:")) {
        const base64Value = config.substring(7);
        try {
          return Buffer.from(base64Value, "base64");
        } catch (e) {
          console.error("Failed to decode base64 dbCryptConfig, returning empty buffer:", e);
          return Buffer.alloc(0);
        }
      }
      return Buffer.from(config, "utf8");
    }
    Connection.decodeResponse = decodeResponse;
    Connection.fetch_blob_async_transaction = fetch_blob_async_transaction;
    Connection.fetch_blob_async = fetch_blob_async;
    Connection.joinBlobSegments = joinBlobSegments;
    Connection.parseValueIfJson = parseValueIfJson;
    Connection.describe = describe;
    Connection.doSynchronousLoop = doSynchronousLoop;
    Connection.parseCryptKeys = parseCryptKeys;
    Connection.clearAuthPluginCache = clearAuthPluginCache;
    Connection.resetLegacyAuthWarning = resetLegacyAuthWarning;
    module2.exports = Connection;
  }
});

// node_modules/node-firebird/lib/pool-lease.js
var require_pool_lease = __commonJS({
  "node_modules/node-firebird/lib/pool-lease.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.releasedError = releasedError;
    exports2.createLease = createLease;
    var sql_template_1 = require_sql_template();
    var ALWAYS_ALLOWED = /* @__PURE__ */ new Set([
      "on",
      "once",
      "off",
      "addListener",
      "prependListener",
      "prependOnceListener",
      "removeListener",
      "removeAllListeners",
      "listeners",
      "rawListeners",
      "listenerCount",
      "eventNames",
      "emit",
      "getMaxListeners",
      "setMaxListeners",
      "escape",
      "constructor"
    ]);
    var PROMISE_METHODS = /* @__PURE__ */ new Set(["withTransaction", "withConnection"]);
    function releasedError() {
      const err = new Error("Connection has been released to the pool: this lease can no longer be used");
      err.code = "FIREBIRD_CONNECTION_RELEASED";
      return err;
    }
    function fail(prop, args) {
      const err = releasedError();
      if (typeof prop === "string" && prop.endsWith("Async") || PROMISE_METHODS.has(prop)) {
        return Promise.reject(err);
      }
      const last = args[args.length - 1];
      if (typeof last === "function") {
        process.nextTick(last, err);
        return void 0;
      }
      throw err;
    }
    function createLease(db) {
      let released = false;
      const wrappers = /* @__PURE__ */ new Map();
      let sqlTag;
      let proxy;
      function detach(callback, ...rest) {
        if (released) {
          if (typeof callback === "function")
            process.nextTick(callback);
          return proxy;
        }
        released = true;
        db.detach(callback, ...rest);
        return proxy;
      }
      function detachAsync() {
        return new Promise((resolve, reject) => {
          detach((err) => err ? reject(err) : resolve());
        });
      }
      proxy = new Proxy(db, {
        get(target, prop, _receiver) {
          if (prop === "detach")
            return detach;
          if (prop === "detachAsync")
            return detachAsync;
          if (prop === "released")
            return released;
          if (prop === "sql") {
            return sqlTag || (sqlTag = (0, sql_template_1.makeSqlTag)((text, params, options) => proxy.queryAsync(text, params, { ...options, namedPlaceholders: false })));
          }
          const value = Reflect.get(target, prop, target);
          if (typeof value !== "function" || ALWAYS_ALLOWED.has(prop)) {
            return typeof value === "function" ? value.bind(target) : value;
          }
          let wrapper = wrappers.get(prop);
          if (!wrapper) {
            wrapper = function(...args) {
              if (released)
                return fail(prop, args);
              const result = value.apply(target, args);
              return result === target ? proxy : result;
            };
            wrappers.set(prop, wrapper);
          }
          return wrapper;
        }
      });
      return proxy;
    }
  }
});

// node_modules/node-firebird/lib/pool.js
var require_pool = __commonJS({
  "node_modules/node-firebird/lib/pool.js"(exports2, module2) {
    "use strict";
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    var events_1 = __importDefault(require("events"));
    var callback_1 = require_callback();
    var diagnostics_1 = require_diagnostics();
    var pool_lease_1 = require_pool_lease();
    var Pool = class extends events_1.default.EventEmitter {
      constructor(attach, max, options) {
        super();
        if (options && options.onConnect !== void 0 && options.onConnect !== null && typeof options.onConnect !== "function") {
          throw new TypeError("Invalid onConnect option: expected a function");
        }
        this.attach = attach;
        this.internaldb = [];
        this.pooldb = [];
        this.dbinuse = 0;
        this._creating = 0;
        this.max = max || 4;
        this.min = options && options.min > 0 ? Math.min(options.min, this.max) : 0;
        this.idleTimeoutMillis = options && options.idleTimeoutMillis > 0 ? options.idleTimeoutMillis : 0;
        this.maxUses = options && options.maxUses > 0 ? options.maxUses : 0;
        this.maxLifetimeMillis = options && options.maxLifetimeMillis > 0 ? options.maxLifetimeMillis : 0;
        this.resetOnRelease = Boolean(options && options.resetOnRelease);
        this.leases = Boolean(options && options.leases);
        this.onConnect = options && typeof options.onConnect === "function" ? options.onConnect : null;
        this.queueTimeoutMillis = options && options.queueTimeoutMillis > 0 ? options.queueTimeoutMillis : 0;
        this.allowExitOnIdle = Boolean(options && options.allowExitOnIdle);
        this.pingIntervalMillis = options && options.pingIntervalMillis > 0 ? options.pingIntervalMillis : 0;
        this.pingTimeoutMillis = options && options.pingTimeoutMillis > 0 ? options.pingTimeoutMillis : options && options.socketTimeout > 0 ? options.socketTimeout : options && options.connectTimeout > 0 ? options.connectTimeout : 5e3;
        this.pending = [];
        this.options = options;
        this._destroyed = false;
        this._reaper = null;
        var sweepBasis = Math.min(this.idleTimeoutMillis || Infinity, this.maxLifetimeMillis || Infinity);
        if (sweepBasis !== Infinity) {
          var self = this;
          var interval = Math.min(Math.max(sweepBasis / 2, 100), 3e4);
          this._reaper = setInterval(function() {
            self._reap();
          }, interval);
          if (this._reaper.unref)
            this._reaper.unref();
        }
      }
      /** True when the connection exceeded maxUses / maxLifetimeMillis.
       *  Both stamps are set unconditionally when the pool creates the
       *  connection, so they can be read bare here. */
      _isExpired(db) {
        if (this.maxUses > 0 && db.__poolUseCount >= this.maxUses)
          return true;
        if (this.maxLifetimeMillis > 0 && Date.now() - db.__poolCreatedAt >= this.maxLifetimeMillis)
          return true;
        return false;
      }
      /** Close a healthy pooled connection for good (reaper/retirement path). */
      _retire(db) {
        var self = this;
        this._forget(db);
        db.connection._pooled = false;
        try {
          db.detach(function(err) {
            if (err)
              self._emitError(err, db);
          });
        } catch (e) {
          self._emitError(e, db);
        }
      }
      /** What get() gives the caller: the Database, or a lease over it. */
      _handOut(db) {
        return this.leases ? (0, pool_lease_1.createLease)(db) : db;
      }
      /** Let the event loop exit while `db` sits idle in the pool. */
      _unrefSocket(db) {
        const sock = db && db.connection && db.connection._socket;
        if (sock && typeof sock.unref === "function") {
          sock.unref();
        }
        const evtConn = db && db._eventConnection;
        if (evtConn && evtConn._socket && (!evtConn.channels || evtConn.channels.size === 0) && typeof evtConn._socket.unref === "function") {
          evtConn._socket.unref();
        }
      }
      /** Keep the event loop alive again once `db` leaves the idle list. */
      _refSocket(db) {
        const sock = db && db.connection && db.connection._socket;
        if (sock && typeof sock.ref === "function") {
          sock.ref();
        }
        const evtConn = db && db._eventConnection;
        if (evtConn && evtConn._socket && typeof evtConn._socket.ref === "function") {
          evtConn._socket.ref();
        }
      }
      /** Close a connection that has not yet been enrolled into `internaldb`. */
      _discardUnenrolled(db) {
        if (!db)
          return;
        if (this.allowExitOnIdle) {
          this._unrefSocket(db);
        }
        try {
          if (db.connection)
            db.connection._pooled = false;
          db.detach();
        } catch (e) {
        }
      }
      /** Return a released connection to the idle list. */
      _makeIdle(db) {
        db.__poolIdleSince = Date.now();
        this.pooldb.push(db);
        if (this.allowExitOnIdle) {
          this._unrefSocket(db);
        }
        this.emit("release", db);
      }
      /**
       * resetOnRelease: run ALTER SESSION RESET on a released connection, then
       * make it idle. A connection whose reset fails (an open transaction left
       * by the caller, a dropped socket) is closed instead and replaced on
       * demand; the error goes to the 'error' event.
       */
      _resetAndRelease(db) {
        var self = this;
        var done = false;
        function finish(err) {
          if (done)
            return;
          done = true;
          if (err)
            self._emitError(err, db);
          if (self._isDead(db)) {
            self._forget(db);
          } else if (err || self._destroyed) {
            self._retire(db);
          } else {
            self._makeIdle(db);
          }
          self.dbinuse--;
          self.check();
        }
        try {
          db.resetSession(function(err) {
            finish(err);
          });
        } catch (e) {
          finish(e);
        }
      }
      /** Physical connections owned by the pool (idle + in use). */
      get totalCount() {
        return this.internaldb.length;
      }
      /** Connections sitting idle in the pool. */
      get idleCount() {
        return this.pooldb.length;
      }
      /** Connections currently handed out to callers. */
      get activeCount() {
        return this.dbinuse;
      }
      /** get() requests queued for a free slot. */
      get waitingCount() {
        return this.pending.length;
      }
      /** True when the connection can no longer be used. */
      _isDead(db) {
        return !db.connection || db.connection._isClosed || db.connection._isDetach || !db.connection._socket || db.connection._socket.destroyed;
      }
      /** Drop a physical connection from the pool's books and emit 'remove'. */
      _forget(db) {
        var idx = this.internaldb.indexOf(db);
        if (idx !== -1)
          this.internaldb.splice(idx, 1);
        idx = this.pooldb.indexOf(db);
        if (idx !== -1)
          this.pooldb.splice(idx, 1);
        this.emit("remove", db);
      }
      /** Emit 'error' only when someone listens — never crash the app. */
      _emitError(err, db) {
        if (this.listenerCount("error") > 0)
          this.emit("error", err, db);
      }
      /**
       * Idle sweep: evict dead idle connections immediately and close healthy
       * ones that have been idle longer than idleTimeoutMillis, keeping at
       * least `min` physical connections. (issue #329)
       */
      _reap() {
        if (this._destroyed)
          return;
        var self = this;
        var now = Date.now();
        this.pooldb.slice().forEach(function(db) {
          if (self._isDead(db)) {
            self._forget(db);
            return;
          }
          if (self._isExpired(db)) {
            self._retire(db);
            return;
          }
          if (!self.idleTimeoutMillis)
            return;
          if (self.internaldb.length <= self.min)
            return;
          var idleSince = typeof db.__poolIdleSince === "number" ? db.__poolIdleSince : now;
          if (now - idleSince < self.idleTimeoutMillis)
            return;
          self._retire(db);
        });
      }
      _queueTimeoutError() {
        const err = new Error("Queue timeout after " + this.queueTimeoutMillis + "ms waiting for a connection");
        err.code = "FIREBIRD_QUEUE_TIMEOUT";
        return err;
      }
      _clearQueueTimer(cb) {
        if (cb._queueTimer) {
          clearTimeout(cb._queueTimer);
          cb._queueTimer = null;
        }
      }
      _armQueueTimer(cb) {
        if (cb._settled || cb._queueTimer || !cb._queueDeadline)
          return;
        var self = this;
        var remaining = Math.max(0, cb._queueDeadline - Date.now());
        cb._queueTimer = setTimeout(function() {
          cb._queueTimer = null;
          var idx = self.pending.indexOf(cb);
          if (idx !== -1)
            self.pending.splice(idx, 1);
          cb(self._queueTimeoutError(), null);
        }, remaining);
      }
      _requeueWaiter(cb) {
        var self = this;
        if (cb._queueDeadline && Date.now() >= cb._queueDeadline) {
          cb(this._queueTimeoutError(), null);
          if (this.pending.length > 0) {
            setImmediate(function() {
              self.check();
            });
          }
          return;
        }
        this.pending.unshift(cb);
        this._armQueueTimer(cb);
        setImmediate(function() {
          self.check();
        });
      }
      get(callback) {
        const self = this;
        const diag = (0, diagnostics_1.hasPoolCheckoutSubscribers)();
        const diagStart = diag ? (0, diagnostics_1.nowMs)() : 0;
        const entry = function(err, db) {
          if (entry._settled)
            return;
          entry._settled = true;
          self._clearQueueTimer(entry);
          if (diag) {
            (0, diagnostics_1.publishPoolCheckout)(self, diagStart, db, Boolean(entry._diagCreated), err || void 0);
          }
          callback(err, db);
        };
        if (this._destroyed) {
          entry(new Error("Pool has been destroyed"), null);
          return this;
        }
        if (this.queueTimeoutMillis > 0) {
          entry._queueDeadline = Date.now() + this.queueTimeoutMillis;
        }
        this.pending.push(entry);
        this.check();
        if (entry._queueDeadline && !entry._settled && this.pending.indexOf(entry) !== -1) {
          this._armQueueTimer(entry);
        }
        return this;
      }
      check() {
        var self = this;
        if (self._destroyed)
          return self;
        if (self.dbinuse + self._creating >= self.max)
          return self;
        const shifted = self.pending.shift();
        if (!shifted)
          return self;
        const cb = shifted;
        self._clearQueueTimer(cb);
        if (self.pooldb.length) {
          var db = self.pooldb.shift();
          if (self._isDead(db)) {
            self._forget(db);
            self._requeueWaiter(cb);
            return self;
          }
          if (self.allowExitOnIdle) {
            self._refSocket(db);
          }
          var idleMs = typeof db.__poolIdleSince === "number" ? Date.now() - db.__poolIdleSince : 0;
          if (self.pingIntervalMillis > 0 && idleMs >= self.pingIntervalMillis && typeof db.ping === "function") {
            self.dbinuse++;
            db.ping(self.pingTimeoutMillis, function(pingErr) {
              if (self._destroyed) {
                self.dbinuse--;
                self._retire(db);
                cb(new Error("Pool has been destroyed"), null);
                return;
              }
              if (pingErr || self._isDead(db)) {
                self.dbinuse--;
                self._emitError(pingErr || new Error("Connection failed checkout ping"), db);
                if (self._isDead(db)) {
                  self._forget(db);
                } else {
                  self._retire(db);
                }
                self._requeueWaiter(cb);
                return;
              }
              db.__poolUseCount = (db.__poolUseCount || 0) + 1;
              self.emit("acquire", db);
              cb(null, self._handOut(db));
            });
            if (self.pending.length > 0 && self.dbinuse + self._creating < self.max) {
              setImmediate(function() {
                self.check();
              });
            }
            return self;
          }
          self.dbinuse++;
          db.__poolUseCount = (db.__poolUseCount || 0) + 1;
          self.emit("acquire", db);
          cb(null, self._handOut(db));
        } else {
          self._creating++;
          var timedOut = false;
          var timer = null;
          if (self.options.connectTimeout > 0) {
            timer = setTimeout(function() {
              timedOut = true;
              self._creating--;
              cb._diagCreated = true;
              cb(new Error("Connection timeout after " + self.options.connectTimeout + "ms"), null);
              setImmediate(function() {
                self.check();
              });
            }, self.options.connectTimeout);
          }
          this.attach(self.options, function(err, db2) {
            if (timedOut) {
              self._discardUnenrolled(db2);
              return;
            }
            if (timer)
              clearTimeout(timer);
            if (self._destroyed) {
              self._creating--;
              self._discardUnenrolled(db2);
              cb._diagCreated = true;
              cb(new Error("Pool has been destroyed"), null);
              return;
            }
            if (err) {
              self._creating--;
              cb._diagCreated = true;
              cb(err, db2);
              if (self.pending.length > 0) {
                setImmediate(function() {
                  self.check();
                });
              }
              return;
            }
            function enrollAndHandOut(hookErr) {
              self._creating--;
              if (self._destroyed) {
                self._discardUnenrolled(db2);
                cb._diagCreated = true;
                cb(new Error("Pool has been destroyed"), null);
                return;
              }
              if (hookErr) {
                self._discardUnenrolled(db2);
                cb._diagCreated = true;
                cb(hookErr, null);
                if (self.pending.length > 0) {
                  setImmediate(function() {
                    self.check();
                  });
                }
                return;
              }
              if (self.onConnect && db2 && db2.connection && (db2.connection._isClosed || db2.connection._isDetach || db2.connection._socket && db2.connection._socket.destroyed)) {
                self._discardUnenrolled(db2);
                cb._diagCreated = true;
                cb(db2.connection.error || new Error("Connection closed during onConnect"), null);
                if (self.pending.length > 0) {
                  setImmediate(function() {
                    self.check();
                  });
                }
                return;
              }
              self.dbinuse++;
              db2.__poolCreatedAt = Date.now();
              db2.__poolUseCount = 1;
              self.internaldb.push(db2);
              db2.on("detach", function() {
                if (self.pooldb.indexOf(db2) !== -1 || self.internaldb.indexOf(db2) === -1)
                  return;
                if (db2.connection._isClosed || db2.connection._isDetach || db2.connection._pooled === false) {
                  self.internaldb.splice(self.internaldb.indexOf(db2), 1);
                  self.emit("remove", db2);
                } else if (self._destroyed) {
                  self._retire(db2);
                } else if (self._isExpired(db2)) {
                  self._retire(db2);
                } else if (self.resetOnRelease && typeof db2.resetSession === "function") {
                  self._resetAndRelease(db2);
                  return;
                } else {
                  self._makeIdle(db2);
                }
                self.dbinuse--;
                self.check();
              });
              self.emit("connect", db2);
              self.emit("acquire", db2);
              cb._diagCreated = true;
              cb(null, self._handOut(db2));
              if (self.pending.length > 0 && self.dbinuse + self._creating < self.max) {
                setImmediate(function() {
                  self.check();
                });
              }
            }
            if (self.onConnect) {
              var hookRet;
              try {
                hookRet = self.onConnect(db2);
              } catch (syncErr) {
                enrollAndHandOut(syncErr instanceof Error ? syncErr : new Error(String(syncErr)));
                return;
              }
              if (hookRet && (typeof hookRet === "object" || typeof hookRet === "function") && typeof hookRet.then === "function") {
                hookRet.then(function() {
                  process.nextTick(enrollAndHandOut);
                }, function(asyncErr) {
                  var e = asyncErr instanceof Error ? asyncErr : new Error(String(asyncErr));
                  process.nextTick(enrollAndHandOut, e);
                });
                return;
              }
            }
            enrollAndHandOut();
          });
        }
        setImmediate(function() {
          self.check();
        });
        return self;
      }
      destroy(callback) {
        var self = this;
        self._destroyed = true;
        if (self._reaper) {
          clearInterval(self._reaper);
          self._reaper = null;
        }
        var draining = self.pending.splice(0);
        draining.forEach(function(cb) {
          try {
            cb(new Error("Pool is being destroyed"), null);
          } catch (e) {
          }
        });
        var connectionCount = this.internaldb.length;
        var settled = false;
        var firstErr;
        function finish(err) {
          if (settled)
            return;
          settled = true;
          if (callback) {
            callback(err);
          }
        }
        if (connectionCount === 0) {
          finish();
          return;
        }
        function detachCallback(err) {
          if (err && !firstErr) {
            firstErr = err;
          }
          connectionCount--;
          if (connectionCount === 0) {
            finish(firstErr);
          }
        }
        this.internaldb.slice().forEach(function(db) {
          if (db.connection._pooled === false) {
            detachCallback();
            return;
          }
          var _db_in_pool = self.pooldb.indexOf(db);
          if (_db_in_pool !== -1) {
            db.connection._pooled = false;
            if (self._isDead(db)) {
              self._forget(db);
              detachCallback();
              return;
            }
            if (self.allowExitOnIdle) {
              self._refSocket(db);
            }
            db.detach(function(err) {
              self._forget(db);
              if (err && self._isDead(db)) {
                self._emitError(err, db);
                detachCallback();
                return;
              }
              detachCallback(err);
            });
          } else {
            detachCallback();
          }
        });
      }
      /* Promise / async-await API — wrappers over the callback methods above. */
      getAsync() {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.get(cb);
        });
      }
      destroyAsync() {
        var self = this;
        return (0, callback_1.fromCallback)(function(cb) {
          self.destroy(cb);
        });
      }
      /**
       * Run `work` with a connection from the pool, returning it to the pool
       * (detach) when the returned promise settles — success or failure.
       */
      withConnection(work) {
        return (0, callback_1.withPooledConnection)(() => this.getAsync(), work);
      }
    };
    module2.exports = Pool;
  }
});

// node_modules/node-firebird/lib/uri.js
var require_uri = __commonJS({
  "node_modules/node-firebird/lib/uri.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.parseConnectionUri = parseConnectionUri;
    exports2.parseOldStyleConnectionString = parseOldStyleConnectionString;
    exports2.parseConnectionString = parseConnectionString;
    exports2.parseUnixConnectionString = parseUnixConnectionString;
    exports2.normalizeOptions = normalizeOptions;
    var temporal_1 = require_temporal();
    var BOOLEAN_KEYS = /* @__PURE__ */ new Set([
      "lowercase_keys",
      "blobAsText",
      "wireCompression",
      "manager",
      "namedPlaceholders",
      "enableKeepAlive",
      "eventBaseline",
      "native",
      "embedded",
      "wasm",
      "temporal",
      "resetOnRelease",
      "leases",
      "allowExitOnIdle"
    ]);
    var NUMBER_KEYS = /* @__PURE__ */ new Set([
      "port",
      "pageSize",
      "timeout",
      "retryConnectionInterval",
      "blobChunkSize",
      "blobReadChunkSize",
      "wireCrypt",
      "parallelWorkers",
      "maxInlineBlobSize",
      "maxNegotiatedProtocols",
      "connectTimeout",
      "min",
      "idleTimeoutMillis",
      "keepAliveInitialDelay",
      "ipFamily",
      "fetchSize",
      "socketTimeout",
      "pingIntervalMillis",
      "pingTimeoutMillis",
      "maxUses",
      "maxLifetimeMillis",
      "queueTimeoutMillis",
      "statementCacheSize"
    ]);
    var DATE_STRING_TYPES = /* @__PURE__ */ new Set(["DATE", "TIME", "TIMESTAMP"]);
    function coerce(key, value) {
      if (key === "dateStrings") {
        if (/^(1|true|yes|on)$/i.test(value))
          return true;
        if (/^(0|false|no|off)$/i.test(value))
          return false;
        return value.split(",").map(function(s) {
          return s.trim().toUpperCase();
        }).filter(Boolean);
      }
      if (BOOLEAN_KEYS.has(key)) {
        return /^(1|true|yes|on)$/i.test(value);
      }
      if (NUMBER_KEYS.has(key)) {
        var n = Number(value);
        if (Number.isNaN(n)) {
          throw new Error('Invalid numeric value for connection URI option "' + key + '": ' + value);
        }
        return n;
      }
      return value;
    }
    var URI_SCHEMES = {
      "firebird:": void 0,
      "inet:": void 0,
      "inet4:": 4,
      "inet6:": 6
    };
    var LOCAL_SCHEMES = /^(xnet|wnet):$/;
    function parseConnectionUri(uri) {
      var url;
      try {
        url = new URL(uri);
      } catch (e) {
        throw new Error("Invalid connection URI: " + uri);
      }
      var scheme = url.protocol.toLowerCase();
      if (LOCAL_SCHEMES.test(scheme)) {
        throw new Error('Unsupported connection URI scheme "' + scheme.replace(/:$/, "") + '" (local IPC transports are not available over the wire \u2014 use inet:// or firebird://)');
      }
      if (!Object.prototype.hasOwnProperty.call(URI_SCHEMES, scheme)) {
        throw new Error('Unsupported connection URI scheme "' + scheme.replace(/:$/, "") + '" (expected firebird://, inet://, inet4:// or inet6://)');
      }
      var options = {};
      var ipFamily = URI_SCHEMES[scheme];
      if (ipFamily !== void 0) {
        options.ipFamily = ipFamily;
      }
      if (url.hostname) {
        options.host = url.hostname.replace(/^\[(.*)\]$/, "$1");
      }
      if (url.port) {
        options.port = Number(url.port);
      }
      if (url.username) {
        options.user = decodeURIComponent(url.username);
      }
      if (url.password) {
        options.password = decodeURIComponent(url.password);
      }
      var database = decodeURIComponent(url.pathname || "");
      if (database.startsWith("/")) {
        database = database.slice(1);
      }
      if (database.includes("/") && !database.startsWith("/") && !/^[A-Za-z]:\//.test(database)) {
        database = "/" + database;
      }
      if (database) {
        options.database = database;
      }
      url.searchParams.forEach(function(value, key) {
        options[key] = coerce(key, value);
      });
      return options;
    }
    function parseOldStyleConnectionString(str) {
      var options = {};
      var host = null;
      var port = null;
      var database = str;
      var ipv6 = /^\[([^\]]+)\](?:\/([^:]*))?:(.*)$/.exec(str);
      if (ipv6) {
        host = ipv6[1];
        port = ipv6[2] !== void 0 ? ipv6[2] : null;
        database = ipv6[3];
      } else {
        var colon = str.indexOf(":");
        if (colon === 0) {
          throw new Error("Invalid connection string (empty host): " + str);
        }
        if (colon > 1) {
          var hostPart = str.slice(0, colon);
          database = str.slice(colon + 1);
          var slash = hostPart.indexOf("/");
          if (slash !== -1) {
            host = hostPart.slice(0, slash);
            port = hostPart.slice(slash + 1);
            if (!host) {
              throw new Error("Invalid connection string (empty host): " + str);
            }
          } else {
            host = hostPart;
          }
        }
      }
      if (!database) {
        throw new Error("Invalid connection string (empty database): " + str);
      }
      if (host) {
        options.host = host;
      }
      if (port !== null) {
        var n = Number(port);
        if (!/^\d+$/.test(port) || n < 1 || n > 65535) {
          throw new Error('Invalid port in connection string "' + str + '" (service names are not supported \u2014 use a numeric port)');
        }
        options.port = n;
      }
      options.database = database;
      return options;
    }
    var URI_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
    function parseConnectionString(str) {
      if (/^unix:\/\//i.test(str))
        return parseUnixConnectionString(str);
      return URI_SCHEME.test(str) ? parseConnectionUri(str) : parseOldStyleConnectionString(str);
    }
    function parseUnixConnectionString(str) {
      var rest = str.slice("unix://".length);
      var from = /^[A-Za-z]:[\\/]/.test(rest) ? 2 : 0;
      var colon = rest.indexOf(":", from);
      var socketPath = colon === -1 ? "" : rest.slice(0, colon);
      var database = colon === -1 ? "" : rest.slice(colon + 1);
      if (!socketPath || !database) {
        throw new Error('Invalid connection string "' + str + '" (expected unix://<socket path>:<database>)');
      }
      return { socketPath, database };
    }
    function normalizeOptions(options) {
      if (typeof options === "string") {
        options = parseConnectionString(options);
      }
      const normalized = applyEnvDefaults(options);
      const numericMode = normalized && normalized.numericMode;
      if (numericMode !== void 0 && numericMode !== "lossy" && numericMode !== "safe" && numericMode !== "string") {
        throw new Error("Invalid numericMode option: " + numericMode + ' (expected "lossy", "safe", or "string")');
      }
      const dateStrings = normalized && normalized.dateStrings;
      if (dateStrings !== void 0 && typeof dateStrings !== "boolean") {
        if (!Array.isArray(dateStrings) || dateStrings.some((t) => typeof t !== "string" || !DATE_STRING_TYPES.has(t.toUpperCase()))) {
          throw new Error("Invalid dateStrings option: " + JSON.stringify(dateStrings) + ' (expected boolean or array of "DATE", "TIME", "TIMESTAMP")');
        }
      }
      const temporalError = (0, temporal_1.temporalUnavailable)(normalized);
      if (temporalError) {
        throw temporalError;
      }
      return normalized;
    }
    var ENV_FALLBACKS = [
      ["user", "ISC_USER"],
      ["password", "ISC_PASSWORD"],
      ["host", "FIREBIRD_HOST"],
      ["port", "FIREBIRD_PORT"],
      ["database", "FIREBIRD_DATABASE"],
      ["role", "FIREBIRD_ROLE"]
    ];
    function applyEnvDefaults(options) {
      let out = options;
      for (const [key, envName] of ENV_FALLBACKS) {
        const value = process.env[envName];
        if (value === void 0 || value === "") {
          continue;
        }
        if (key === "database" && options.manager) {
          continue;
        }
        if (out[key] === void 0 || out[key] === null || out[key] === "") {
          if (out === options) {
            out = { ...options };
          }
          if (key === "port") {
            const port = Number(value);
            if (!Number.isFinite(port) || port <= 0) {
              throw new Error("Invalid FIREBIRD_PORT environment variable: " + value);
            }
            out[key] = port;
          } else {
            out[key] = value;
          }
        }
      }
      return out;
    }
  }
});

// node_modules/node-firebird/lib/pool-cluster.js
var require_pool_cluster = __commonJS({
  "node_modules/node-firebird/lib/pool-cluster.js"(exports2) {
    "use strict";
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    Object.defineProperty(exports2, "__esModule", { value: true });
    var events_1 = __importDefault(require("events"));
    var callback_1 = require_callback();
    var uri_1 = require_uri();
    var pool_1 = __importDefault(require_pool());
    function patternToRegExp(pattern) {
      const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
      return new RegExp("^" + escaped + "$");
    }
    var PoolCluster = class extends events_1.default.EventEmitter {
      constructor(attach, options) {
        super();
        this.nodes = /* @__PURE__ */ new Map();
        this.rrIndex = /* @__PURE__ */ new Map();
        this._destroyed = false;
        options = options || {};
        this.attach = attach;
        this.defaults = options.defaults || {};
        this.max = options.max && options.max > 0 ? options.max : 4;
        this.selector = options.selector || "rr";
        this.removeNodeErrorCount = options.removeNodeErrorCount !== void 0 ? options.removeNodeErrorCount : 5;
        this.restoreNodeTimeout = options.restoreNodeTimeout !== void 0 ? options.restoreNodeTimeout : 3e4;
        for (const [name, overrides] of Object.entries(options.nodes || {})) {
          this.add(name, overrides);
        }
      }
      /** Register a node; its pool is created lazily-safe right away. */
      add(name, overrides) {
        if (this._destroyed) {
          throw new Error("PoolCluster has been destroyed");
        }
        if (this.nodes.has(name)) {
          throw new Error("PoolCluster node already exists: " + name);
        }
        if (typeof overrides === "string") {
          overrides = (0, uri_1.parseConnectionString)(overrides);
        }
        const nodeOptions = { ...this.defaults, ...overrides || {} };
        this.nodes.set(name, {
          name,
          options: nodeOptions,
          pool: new pool_1.default(this.attach, nodeOptions.max || this.max, { ...nodeOptions, isPool: true }),
          online: true,
          errorCount: 0,
          restoreTimer: null
        });
        return this;
      }
      /** Remove a node for good, destroying its pool. */
      remove(name, callback) {
        const node = this.nodes.get(name);
        if (!node) {
          if (callback)
            callback();
          return;
        }
        this.nodes.delete(name);
        if (node.restoreTimer) {
          clearTimeout(node.restoreTimer);
        }
        this.emit("remove", name);
        node.pool.destroy(callback);
      }
      /** Bring an offline node back into rotation immediately. */
      restore(name) {
        const node = this.nodes.get(name);
        if (!node || node.online) {
          return;
        }
        if (node.restoreTimer) {
          clearTimeout(node.restoreTimer);
          node.restoreTimer = null;
        }
        node.online = true;
        node.errorCount = 0;
        this.emit("online", name);
      }
      /** name → { online, errorCount, pool metrics } for every node. */
      status() {
        const out = {};
        for (const node of this.nodes.values()) {
          out[node.name] = {
            online: node.online,
            errorCount: node.errorCount,
            totalCount: node.pool.totalCount,
            idleCount: node.pool.idleCount,
            activeCount: node.pool.activeCount,
            waitingCount: node.pool.waitingCount
          };
        }
        return out;
      }
      matching(pattern) {
        const re = patternToRegExp(pattern);
        const out = [];
        for (const node of this.nodes.values()) {
          if (re.test(node.name)) {
            out.push(node);
          }
        }
        return out;
      }
      pick(pattern, selector, exclude) {
        const candidates = this.matching(pattern).filter((n) => n.online && !exclude.has(n.name));
        if (!candidates.length) {
          return null;
        }
        if (selector === "random") {
          return candidates[Math.floor(Math.random() * candidates.length)];
        }
        if (selector === "order") {
          return candidates[0];
        }
        const index = this.rrIndex.get(pattern) || 0;
        if (exclude.size === 0) {
          this.rrIndex.set(pattern, index + 1);
        }
        return candidates[index % candidates.length];
      }
      noteFailure(node) {
        if (!this.nodes.has(node.name)) {
          return;
        }
        node.errorCount++;
        if (!this.removeNodeErrorCount || node.errorCount < this.removeNodeErrorCount || !node.online) {
          return;
        }
        node.online = false;
        this.emit("offline", node.name);
        if (this.restoreNodeTimeout > 0) {
          node.restoreTimer = setTimeout(() => {
            node.restoreTimer = null;
            this.restore(node.name);
          }, this.restoreNodeTimeout);
          if (node.restoreTimer.unref) {
            node.restoreTimer.unref();
          }
        }
      }
      /**
       * Acquire a connection from a node matching `pattern` (default '*').
       * Connection failures mark the node and FAIL OVER to the next
       * matching online node; only when every candidate has failed does the
       * callback receive the last error. Release connections with
       * db.detach(), exactly like a plain pool.
       */
      get(pattern, selector, callback) {
        if (typeof pattern === "function") {
          callback = pattern;
          pattern = "*";
        }
        if (typeof selector === "function") {
          callback = selector;
          selector = void 0;
        }
        if (this._destroyed) {
          callback(new Error("PoolCluster has been destroyed"), null);
          return;
        }
        const sel = selector || this.selector;
        const tried = /* @__PURE__ */ new Set();
        const self = this;
        const attempt = (lastError) => {
          const node = self.pick(pattern, sel, tried);
          if (!node) {
            callback(lastError || new Error('PoolCluster: no online node matches pattern "' + pattern + '"'), null);
            return;
          }
          tried.add(node.name);
          node.pool.get((err, db) => {
            if (err) {
              self.noteFailure(node);
              attempt(err);
              return;
            }
            node.errorCount = 0;
            callback(null, db);
          });
        };
        attempt();
      }
      getAsync(pattern, selector) {
        const self = this;
        return (0, callback_1.fromCallback)((cb) => self.get(pattern || "*", selector, cb));
      }
      /**
       * A pool-like facade bound to a pattern (mysql2's cluster.of):
       * { get, getAsync, withConnection } routed through the cluster's
       * selection and failover.
       */
      of(pattern, selector) {
        const self = this;
        return {
          get(callback) {
            self.get(pattern, selector, callback);
          },
          getAsync() {
            return self.getAsync(pattern, selector);
          },
          withConnection(work) {
            return self.withConnection(pattern, work, selector);
          }
        };
      }
      /** Run `work` with a connection from a matching node, always released. */
      withConnection(pattern, work, selector) {
        return (0, callback_1.withPooledConnection)(() => this.getAsync(pattern, selector), work);
      }
      /** Destroy every node's pool. */
      destroy(callback) {
        this._destroyed = true;
        const nodes = [...this.nodes.values()];
        this.nodes.clear();
        let remaining = nodes.length;
        if (!remaining) {
          if (callback)
            callback();
          return;
        }
        let firstError = null;
        for (const node of nodes) {
          if (node.restoreTimer) {
            clearTimeout(node.restoreTimer);
          }
          node.pool.destroy((err) => {
            if (err && !firstError)
              firstError = err;
            if (--remaining === 0 && callback)
              callback(firstError);
          });
        }
      }
      destroyAsync() {
        const self = this;
        return (0, callback_1.fromCallback)((cb) => self.destroy(cb));
      }
    };
    exports2.default = PoolCluster;
  }
});

// node_modules/node-firebird/lib/native.js
var require_native = __commonJS({
  "node_modules/node-firebird/lib/native.js"(exports2) {
    "use strict";
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.native = exports2.NativeDatabase = exports2.NativeTransaction = void 0;
    exports2.loadNativeDriver = loadNativeDriver;
    exports2.hasNativeDriver = hasNativeDriver;
    exports2.attachNative = attachNative;
    exports2.createNative = createNative;
    exports2.attachOrCreateNative = attachOrCreateNative;
    exports2.dropNative = dropNative;
    exports2.poolNative = poolNative;
    var events_1 = __importDefault(require("events"));
    var fs_1 = __importDefault(require("fs"));
    var os_1 = __importDefault(require("os"));
    var path_1 = __importDefault(require("path"));
    var callback_1 = require_callback();
    var const_1 = __importDefault(require_const());
    var utils_1 = require_utils();
    var named_params_1 = require_named_params();
    var temporal_1 = require_temporal();
    var time_zones_1 = require_time_zones();
    var credentials_1 = require_credentials();
    var sql_template_1 = require_sql_template();
    var xsqlvar_1 = require_xsqlvar();
    var pool_1 = __importDefault(require_pool());
    var uri_1 = require_uri();
    var diagnostics_1 = require_diagnostics();
    var cachedNativeModule = void 0;
    function loadNativeDriver() {
      if (cachedNativeModule !== void 0) {
        return cachedNativeModule;
      }
      const candidates = [];
      if (process.env.FIREBIRD_NATIVE_DRIVER_PATH) {
        candidates.push(process.env.FIREBIRD_NATIVE_DRIVER_PATH);
      }
      candidates.push("node-firebird-driver-native");
      candidates.push(path_1.default.resolve(__dirname, "../../node-firebird-drivers/packages/node-firebird-driver-native"));
      for (const candidate of candidates) {
        try {
          const mod = require(candidate);
          if (mod && typeof mod.createNativeClient === "function") {
            cachedNativeModule = mod;
            return mod;
          }
        } catch {
        }
      }
      cachedNativeModule = null;
      return null;
    }
    function hasNativeDriver() {
      if (nativeClientLoadable === void 0) {
        try {
          nativeClientLoadable = loadNativeDriver() !== null && Boolean(getNativeClient());
        } catch {
          nativeClientLoadable = false;
        }
      }
      return nativeClientLoadable;
    }
    var nativeClientLoadable;
    function requireNativeDriver() {
      const mod = loadNativeDriver();
      if (!mod) {
        throw new Error('Optional native driver "node-firebird-driver-native" is not installed or its native binding is not built. Install it with: npm install node-firebird-driver-native');
      }
      return mod;
    }
    async function affectedRecords(stmt) {
      const handle = stmt && stmt.statementHandle;
      const client = stmt && stmt.attachment && stmt.attachment.client;
      if (!handle || typeof handle.getAffectedRecordsAsync !== "function" || !client) {
        return 0;
      }
      try {
        const n = await client.statusAction((status) => handle.getAffectedRecordsAsync(status));
        return Number(n) || 0;
      } catch {
        return 0;
      }
    }
    var sharedNativeClient = null;
    function ensureFirebirdLockPermissions() {
      try {
        for (const name of fs_1.default.readdirSync("/tmp/firebird")) {
          try {
            fs_1.default.chmodSync(path_1.default.join("/tmp/firebird", name), 438);
          } catch {
          }
        }
      } catch {
      }
    }
    function getNativeClient(customLibFilename) {
      const mod = requireNativeDriver();
      if (!process.env.FIREBIRD_LOCK) {
        process.env.FIREBIRD_LOCK = os_1.default.tmpdir();
      }
      ensureFirebirdLockPermissions();
      if (customLibFilename) {
        return mod.createNativeClient(customLibFilename);
      }
      if (!sharedNativeClient || !sharedNativeClient.isValid) {
        sharedNativeClient = mod.createNativeClient(mod.getDefaultLibraryFilename());
      }
      return sharedNativeClient;
    }
    function formatNativeUri(options) {
      const db = options.database || options.filename;
      if (!db) {
        throw new Error("No database specified");
      }
      if (options.embedded) {
        return db;
      }
      const host = options.host || const_1.default.DEFAULT_HOST;
      const port = options.port || const_1.default.DEFAULT_PORT;
      return `${host}/${port}:${db}`;
    }
    function buildConnectOptions(options) {
      const connectOpts = {
        username: options.user || const_1.default.DEFAULT_USER,
        password: options.password || const_1.default.DEFAULT_PASSWORD
      };
      if (options.role) {
        connectOpts.role = options.role;
      }
      if (options.searchPath) {
        connectOpts.searchPath = options.searchPath;
      } else if (options.defaultSchema) {
        connectOpts.searchPath = [options.defaultSchema, "PUBLIC"];
      }
      return connectOpts;
    }
    function mapTransactionOptions(options) {
      if (!options) {
        return void 0;
      }
      const isoArray = Array.isArray(options) ? options : options.isolation;
      const readOnly = !Array.isArray(options) && Boolean(options.readOnly);
      const result = {};
      if (readOnly || isoArray && isoArray.includes(const_1.default.isc_tpb_read)) {
        result.accessMode = "READ_ONLY";
      } else {
        result.accessMode = "READ_WRITE";
      }
      if (isoArray) {
        if (isoArray.includes(const_1.default.isc_tpb_consistency)) {
          result.isolation = "CONSISTENCY";
        } else if (isoArray.includes(const_1.default.isc_tpb_concurrency)) {
          result.isolation = "SNAPSHOT";
        } else if (isoArray.includes(const_1.default.isc_tpb_read_committed)) {
          result.isolation = "READ_COMMITTED";
          result.readCommittedMode = isoArray.includes(const_1.default.isc_tpb_no_rec_version) ? "NO_RECORD_VERSION" : "RECORD_VERSION";
        }
      }
      return result;
    }
    function objectRow(values, labels) {
      const row = {};
      for (let i = 0; i < labels.length; i++) {
        (0, xsqlvar_1.setCell)(row, labels[i], values[i]);
      }
      return row;
    }
    function transformObjectRow(rawRow, lowercaseKeys, transformFn) {
      if (!lowercaseKeys && !transformFn) {
        return rawRow;
      }
      const out = {};
      for (const rawKey of Object.keys(rawRow)) {
        let key = lowercaseKeys ? rawKey.toLowerCase() : rawKey;
        if (transformFn) {
          try {
            key = transformFn(key);
          } catch {
          }
        }
        (0, xsqlvar_1.setCell)(out, key, rawRow[rawKey]);
      }
      return out;
    }
    function temporalResults(queryOptions, options) {
      if (!(0, temporal_1.wantsTemporal)(queryOptions && queryOptions.temporal !== void 0 ? queryOptions : options))
        return false;
      (0, temporal_1.requireTemporal)();
      return true;
    }
    function temporalRow(descs, row) {
      for (let i = 0; i < descs.length && i < row.length; i++) {
        const v = row[i];
        if (v === null || v === void 0)
          continue;
        switch (descs[i].type & ~1) {
          case 570:
            if (v instanceof Date)
              row[i] = (0, temporal_1.toPlainDate)(v.getFullYear(), v.getMonth() + 1, v.getDate());
            break;
          case 560:
            if (v instanceof Date)
              row[i] = (0, temporal_1.toPlainTime)(v.getHours(), v.getMinutes(), v.getSeconds(), v.getMilliseconds() * 10);
            break;
          case 510:
            if (v instanceof Date) {
              row[i] = (0, temporal_1.toPlainDateTime)(v.getFullYear(), v.getMonth() + 1, v.getDate(), v.getHours(), v.getMinutes(), v.getSeconds(), v.getMilliseconds() * 10);
            }
            break;
          case 32754:
          case 32748:
            if (v.date instanceof Date) {
              row[i] = (0, temporal_1.toZonedDateTime)(BigInt(v.date.getTime()) * 1000000n, v.timeZone || null, v.offset);
            }
            break;
          case 32756:
          case 32750:
            if (v.date instanceof Date) {
              const d = v.date;
              const ticks = ((d.getUTCHours() * 60 + d.getUTCMinutes()) * 60 + d.getUTCSeconds()) * 1e4 + d.getUTCMilliseconds() * 10;
              row[i] = (0, temporal_1.zonedTimeText)(ticks, v.timeZone || (0, time_zones_1.offsetText)(v.offset || 0), v.offset);
            }
            break;
        }
      }
    }
    function nativeTemporal(value, kind, type) {
      let target;
      switch (type) {
        case 570:
          target = "DATE";
          break;
        // SQL_TYPE_DATE
        case 560:
          target = "TIME";
          break;
        // SQL_TYPE_TIME
        case 510:
          target = "TIMESTAMP";
          break;
        // SQL_TIMESTAMP
        case 32756:
        case 32750:
          target = "TIME_TZ";
          break;
        // SQL_TIME_TZ(_EX)
        case 32754:
        case 32748:
          target = "TIMESTAMP_TZ";
          break;
        // SQL_TIMESTAMP_TZ(_EX)
        default:
          return value.toString();
      }
      (0, temporal_1.checkTemporalTarget)(kind, target);
      if (target === "TIME_TZ" || target === "TIMESTAMP_TZ") {
        if (kind === "Instant")
          return { date: new Date(value.epochMilliseconds), timeZone: "UTC" };
        if (kind === "ZonedDateTime")
          return { date: new Date(value.epochMilliseconds), timeZone: value.timeZoneId };
        throw new TypeError("Temporal." + kind + " cannot be sent as a " + target.replace("_TZ", " WITH TIME ZONE") + " parameter on the native backend: use a ZonedDateTime or an Instant");
      }
      return (0, temporal_1.wallDate)(value, kind);
    }
    var NativeTransaction = class {
      constructor(db, nativeTx) {
        this._savepointDepth = 0;
        this.db = db;
        this.nativeTx = nativeTx;
        this.connection = db.connection;
      }
      get sql() {
        return this._sql || (this._sql = (0, sql_template_1.makeSqlTag)((text, params, options) => this.queryAsync(text, params, { ...options, namedPlaceholders: false })));
      }
      _prepareParams(query, params, options) {
        const useNamed = options && options.namedPlaceholders !== void 0 ? Boolean(options.namedPlaceholders) : Boolean(this.db.options && this.db.options.namedPlaceholders);
        if (useNamed && params && typeof params === "object" && !Array.isArray(params)) {
          const parsed = (0, named_params_1.parseNamedPlaceholders)(query);
          if (parsed.names) {
            const values = parsed.names.map((n) => params[n]);
            return { sql: parsed.sql, values };
          }
        }
        if (params === void 0 || params === null) {
          return { sql: query, values: [] };
        }
        return { sql: query, values: Array.isArray(params) ? params : [params] };
      }
      async _normalizeInputValues(stmt, values) {
        if (!values || values.length === 0) {
          return values;
        }
        const inDescs = stmt._inDescriptors;
        const normalized = values.slice();
        for (let i = 0; i < normalized.length; i++) {
          const val = normalized[i];
          if (val === null || val === void 0) {
            continue;
          }
          const desc = inDescs && inDescs[i];
          const kind = (0, temporal_1.temporalKind)(val);
          if (kind) {
            normalized[i] = nativeTemporal(val, kind, desc ? desc.type : 0);
            continue;
          }
          const isBlobParam = desc && desc.type === 520;
          if (isBlobParam) {
            let buf = null;
            if (Buffer.isBuffer(val)) {
              buf = val;
            } else if (typeof val === "string") {
              buf = Buffer.from(val, "utf8");
            } else if (val instanceof Uint8Array) {
              buf = Buffer.from(val.buffer, val.byteOffset, val.byteLength);
            }
            if (buf !== null) {
              const blobStream = await this.db.attachment.createBlob(this.nativeTx);
              try {
                for (let offset = 0; offset < buf.length; offset += 16384) {
                  await blobStream.write(buf.subarray(offset, offset + 16384));
                }
                await blobStream.close();
                normalized[i] = blobStream.blob;
              } catch (err) {
                try {
                  await blobStream.cancel();
                } catch {
                }
                throw err;
              }
            }
          }
        }
        return normalized;
      }
      async _readBlobValue(blobVal, subType) {
        const stream = await this.db.attachment.openBlob(this.nativeTx, blobVal);
        try {
          const chunks = [];
          const chunkBuf = Buffer.alloc(16384);
          while (true) {
            const bytesRead = await stream.read(chunkBuf);
            if (bytesRead <= 0)
              break;
            chunks.push(Buffer.from(chunkBuf.subarray(0, bytesRead)));
          }
          const full = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
          return subType === 1 ? full.toString("utf8") : full;
        } finally {
          try {
            await stream.close();
          } catch {
          }
        }
      }
      async _resolveRowBlobs(stmt, row, asObject, temporal = false) {
        const outDescs = stmt._outDescriptors;
        if (temporal && outDescs && Array.isArray(row)) {
          temporalRow(outDescs, row);
        }
        if (!outDescs || !stmt._hasOutputBlobs || !row) {
          return row;
        }
        if (asObject) {
          for (let i = 0; i < outDescs.length; i++) {
            const d = outDescs[i];
            if (d.type === 520) {
              const v = row[d.alias];
              if (v && typeof v === "object" && v.id instanceof Uint8Array && v.attachment) {
                row[d.alias] = await this._readBlobValue(v, d.subType);
              }
            }
          }
        } else if (Array.isArray(row)) {
          for (let i = 0; i < outDescs.length; i++) {
            const d = outDescs[i];
            if (d.type === 520) {
              const v = row[i];
              if (v && typeof v === "object" && v.id instanceof Uint8Array && v.attachment) {
                row[i] = await this._readBlobValue(v, d.subType);
              }
            }
          }
        }
        return row;
      }
      async _runQuery(query, params, asObject, options) {
        const diagStart = (0, diagnostics_1.hasQuerySubscribers)() ? (0, diagnostics_1.publishQueryStart)(query, params, this.db.options, this, false) : 0;
        const { sql, values: rawValues } = this._prepareParams(query, params, options);
        const stmt = await this.db._acquireStatement(this.nativeTx, sql);
        let shouldCache = true;
        let isSelect = false;
        let resultValue;
        try {
          const values = await this._normalizeInputValues(stmt, rawValues);
          const lowercaseKeys = Boolean(this.db.options && this.db.options.lowercase_keys);
          const transformFn = (0, xsqlvar_1.resolveKeyTransform)(options, this.db.options);
          const fetchSize = options && options.fetchSize || this.db.options && this.db.options.fetchSize;
          const fetchOpts = fetchSize ? { fetchSize } : void 0;
          const temporal = temporalResults(options, this.db.options);
          if (stmt.hasResultSet) {
            isSelect = true;
            const rs = await stmt.executeQuery(this.nativeTx, values);
            try {
              const allRows = [];
              if (asObject) {
                const rowLabels = await stmt.columnLabels || [];
                while (true) {
                  const chunk = await rs.fetch(fetchOpts);
                  if (!chunk || chunk.length === 0)
                    break;
                  for (let i = 0; i < chunk.length; i++) {
                    const resolved = await this._resolveRowBlobs(stmt, chunk[i], false, temporal);
                    allRows.push(transformObjectRow(objectRow(resolved, rowLabels), lowercaseKeys, transformFn));
                  }
                }
              } else {
                while (true) {
                  const chunk = await rs.fetch(fetchOpts);
                  if (!chunk || chunk.length === 0)
                    break;
                  for (let i = 0; i < chunk.length; i++) {
                    const resolved = await this._resolveRowBlobs(stmt, chunk[i], false, temporal);
                    allRows.push(resolved);
                  }
                }
              }
              if (options && options.withMeta) {
                const labels = await stmt.columnLabels || [];
                resultValue = {
                  rows: allRows,
                  fields: labels.map((alias) => ({ alias, field: alias })),
                  affectedRows: allRows.length,
                  warnings: []
                };
              } else {
                resultValue = allRows;
              }
              (0, diagnostics_1.publishQueryEnd)(diagStart, query, params, this.db.options, this, allRows.length, true, false);
              return resultValue;
            } finally {
              await rs.close();
            }
          } else {
            const stmtType = await stmt.type;
            if (stmtType === 5) {
              shouldCache = false;
            }
            const labels = await stmt.columnLabels || [];
            if (labels.length > 0) {
              if (asObject) {
                const arr = await stmt.executeSingleton(this.nativeTx, values);
                const resolved = await this._resolveRowBlobs(stmt, arr || [], false, temporal);
                const transformed = transformObjectRow(objectRow(resolved, labels), lowercaseKeys, transformFn);
                resultValue = options && options.withMeta ? { rows: [transformed], fields: labels.map((alias) => ({ alias, field: alias })), affectedRows: 1, warnings: [] } : transformed;
              } else {
                const arr = await stmt.executeSingleton(this.nativeTx, values);
                const resolved = await this._resolveRowBlobs(stmt, arr, false, temporal);
                resultValue = options && options.withMeta ? { rows: [resolved], fields: labels.map((alias) => ({ alias, field: alias })), affectedRows: 1, warnings: [] } : resolved;
              }
              (0, diagnostics_1.publishQueryEnd)(diagStart, query, params, this.db.options, this, 1, false, false);
              return resultValue;
            }
            await stmt.execute(this.nativeTx, values);
            if (options && options.withMeta) {
              resultValue = {
                rows: [],
                fields: [],
                affectedRows: await affectedRecords(stmt),
                warnings: []
              };
            } else {
              resultValue = void 0;
            }
            (0, diagnostics_1.publishQueryEnd)(diagStart, query, params, this.db.options, this, void 0, isSelect, false);
            return resultValue;
          }
        } catch (err) {
          shouldCache = false;
          const normalizedErr = (0, callback_1.toError)(err);
          (0, diagnostics_1.publishQueryError)(diagStart, query, params, this.db.options, this, normalizedErr, false);
          throw normalizedErr;
        } finally {
          await this.db._releaseStatement(sql, stmt, shouldCache);
        }
      }
      query(query, params, callback, options) {
        if (typeof params === "function") {
          options = callback;
          callback = params;
          params = void 0;
        }
        this._runQuery(query, params, true, options).then((res) => callback && callback(void 0, res), (err) => callback && callback((0, callback_1.toError)(err)));
      }
      execute(query, params, callback, options) {
        if (typeof params === "function") {
          options = callback;
          callback = params;
          params = void 0;
        }
        this._runQuery(query, params, false, options).then((res) => callback && callback(void 0, res), (err) => callback && callback((0, callback_1.toError)(err)));
      }
      executeBatch(query, rows, callback, options) {
        this.executeBatchAsync(query, rows, options).then((res) => callback && callback(void 0, res), (err) => callback && callback((0, callback_1.toError)(err)));
      }
      async executeBatchAsync(query, rows, _options) {
        const diagStart = (0, diagnostics_1.hasQuerySubscribers)() ? (0, diagnostics_1.publishQueryStart)(query, rows, this.db.options, this, true) : 0;
        if (!Array.isArray(rows)) {
          const err = new Error("executeBatch expects an array of parameter rows");
          (0, diagnostics_1.publishQueryError)(diagStart, query, rows, this.db.options, this, err, true);
          throw err;
        }
        if (rows.length === 0) {
          (0, diagnostics_1.publishQueryEnd)(diagStart, query, rows, this.db.options, this, 0, false, true);
          return {
            recordCount: 0,
            updateCounts: [],
            errors: [],
            errorRecordNumbers: [],
            success: true
          };
        }
        const stmt = await this.db._acquireStatement(this.nativeTx, query);
        let shouldCache = true;
        try {
          const updateCounts = [];
          for (let i = 0; i < rows.length; i++) {
            const rawRowParams = Array.isArray(rows[i]) ? rows[i] : [rows[i]];
            const rowParams = await this._normalizeInputValues(stmt, rawRowParams);
            await stmt.execute(this.nativeTx, rowParams);
            updateCounts.push(1);
          }
          (0, diagnostics_1.publishQueryEnd)(diagStart, query, rows, this.db.options, this, rows.length, false, true);
          return {
            recordCount: rows.length,
            updateCounts,
            errors: [],
            errorRecordNumbers: [],
            success: true
          };
        } catch (err) {
          shouldCache = false;
          const normalizedErr = (0, callback_1.toError)(err);
          (0, diagnostics_1.publishQueryError)(diagStart, query, rows, this.db.options, this, normalizedErr, true);
          throw normalizedErr;
        } finally {
          await this.db._releaseStatement(query, stmt, shouldCache);
        }
      }
      sequentially(query, params, on, callback, options = {}) {
        if (typeof params === "function") {
          options = callback;
          callback = on;
          on = params;
          params = void 0;
        }
        const asObject = typeof options === "boolean" ? !options : options?.asObject !== false;
        const queryOpts = typeof options === "object" ? options : void 0;
        (async () => {
          const { sql, values: rawValues } = this._prepareParams(query, params, queryOpts);
          const stmt = await this.db._acquireStatement(this.nativeTx, sql);
          let shouldCache = true;
          try {
            const values = await this._normalizeInputValues(stmt, rawValues);
            const lowercaseKeys = Boolean(this.db.options && this.db.options.lowercase_keys);
            const transformFn = (0, xsqlvar_1.resolveKeyTransform)(queryOpts, this.db.options);
            const temporal = temporalResults(queryOpts, this.db.options);
            const rs = await stmt.executeQuery(this.nativeTx, values);
            const rowLabels = asObject ? await stmt.columnLabels || [] : [];
            try {
              let idx = 0;
              while (true) {
                const batch = await rs.fetch();
                if (!batch || batch.length === 0)
                  break;
                for (let i = 0; i < batch.length; i++) {
                  const resolved = await this._resolveRowBlobs(stmt, batch[i], false, temporal);
                  const row = asObject ? transformObjectRow(objectRow(resolved, rowLabels), lowercaseKeys, transformFn) : resolved;
                  if (on.length >= 4) {
                    await new Promise((resolve, reject) => {
                      on(row, idx++, [], (err) => err ? reject(err) : resolve());
                    });
                  } else {
                    on(row, idx++);
                  }
                }
              }
            } finally {
              await rs.close();
            }
          } catch (err) {
            shouldCache = false;
            throw (0, callback_1.toError)(err);
          } finally {
            await this.db._releaseStatement(sql, stmt, shouldCache);
          }
        })().then(() => callback && callback(), (err) => callback && callback((0, callback_1.toError)(err)));
        return this.db;
      }
      commit(callback) {
        const diagStart = (0, diagnostics_1.hasTransactionSubscribers)() ? (0, diagnostics_1.nowMs)() : 0;
        this.nativeTx.commit().then(() => {
          (0, diagnostics_1.publishTransaction)("commit", diagStart, this.db.options, this);
          if (callback)
            callback();
        }, (err) => {
          const e = (0, callback_1.toError)(err);
          (0, diagnostics_1.publishTransaction)("commit", diagStart, this.db.options, this, void 0, e);
          if (callback)
            callback(e);
        });
      }
      commitRetaining(callback) {
        const diagStart = (0, diagnostics_1.hasTransactionSubscribers)() ? (0, diagnostics_1.nowMs)() : 0;
        this.nativeTx.commitRetaining().then(() => {
          (0, diagnostics_1.publishTransaction)("commitRetaining", diagStart, this.db.options, this);
          if (callback)
            callback();
        }, (err) => {
          const e = (0, callback_1.toError)(err);
          (0, diagnostics_1.publishTransaction)("commitRetaining", diagStart, this.db.options, this, void 0, e);
          if (callback)
            callback(e);
        });
      }
      rollback(callback) {
        const diagStart = (0, diagnostics_1.hasTransactionSubscribers)() ? (0, diagnostics_1.nowMs)() : 0;
        this.nativeTx.rollback().then(() => {
          (0, diagnostics_1.publishTransaction)("rollback", diagStart, this.db.options, this);
          if (callback)
            callback();
        }, (err) => {
          const e = (0, callback_1.toError)(err);
          (0, diagnostics_1.publishTransaction)("rollback", diagStart, this.db.options, this, void 0, e);
          if (callback)
            callback(e);
        });
      }
      rollbackRetaining(callback) {
        const diagStart = (0, diagnostics_1.hasTransactionSubscribers)() ? (0, diagnostics_1.nowMs)() : 0;
        this.nativeTx.rollbackRetaining().then(() => {
          (0, diagnostics_1.publishTransaction)("rollbackRetaining", diagStart, this.db.options, this);
          if (callback)
            callback();
        }, (err) => {
          const e = (0, callback_1.toError)(err);
          (0, diagnostics_1.publishTransaction)("rollbackRetaining", diagStart, this.db.options, this, void 0, e);
          if (callback)
            callback(e);
        });
      }
      queryAsync(query, params, options) {
        return (0, callback_1.fromCallback)((cb) => this.query(query, params, cb, options));
      }
      executeAsync(query, params, options) {
        return (0, callback_1.fromCallback)((cb) => this.execute(query, params, cb, options));
      }
      sequentiallyAsync(query, params, on, options) {
        if (typeof params === "function") {
          options = on;
          on = params;
          params = void 0;
        }
        return (0, callback_1.fromCallback)((cb) => this.sequentially(query, params, on, cb, options));
      }
      commitAsync() {
        return (0, callback_1.fromCallback)((cb) => this.commit(cb));
      }
      commitRetainingAsync() {
        return (0, callback_1.fromCallback)((cb) => this.commitRetaining(cb));
      }
      rollbackAsync() {
        return (0, callback_1.fromCallback)((cb) => this.rollback(cb));
      }
      rollbackRetainingAsync() {
        return (0, callback_1.fromCallback)((cb) => this.rollbackRetaining(cb));
      }
      async savepoint(work) {
        if (typeof work !== "function") {
          throw new Error("savepoint(work) expects a function");
        }
        const name = "NF_SP_" + ++this._savepointDepth;
        try {
          await this.queryAsync("SAVEPOINT " + name);
          let result;
          try {
            result = await work(this);
          } catch (err) {
            try {
              await this.queryAsync("ROLLBACK TO SAVEPOINT " + name);
              await this.queryAsync("RELEASE SAVEPOINT " + name);
            } catch (rollbackErr) {
              if (err && typeof err === "object") {
                err.savepointRollbackError = rollbackErr;
              }
            }
            throw err;
          }
          await this.queryAsync("RELEASE SAVEPOINT " + name);
          return result;
        } finally {
          this._savepointDepth--;
        }
      }
      withSavepoint(work) {
        return this.savepoint(work);
      }
    };
    exports2.NativeTransaction = NativeTransaction;
    var NativeDatabase = class extends events_1.default.EventEmitter {
      constructor(attachment, options) {
        super();
        this.attachment = attachment;
        this.options = options || {};
        const cacheSize = options && options.statementCacheSize && options.statementCacheSize > 0 ? Math.floor(options.statementCacheSize) : options && options.cacheQuery ? options.maxCachedQuery || 100 : 0;
        this._statementCacheSize = cacheSize;
        this._statementCache = cacheSize > 0 ? /* @__PURE__ */ new Map() : null;
        const self = this;
        this.connection = {
          _isClosed: false,
          _isDetach: false,
          _pooled: Boolean(options && options.isPool),
          _pending: [],
          _socket: {
            get destroyed() {
              return !self.attachment || !self.attachment.isValid || self.connection._isClosed;
            }
          },
          options: this.options,
          accept: { protocolVersion: const_1.default.PROTOCOL_VERSION20 },
          db: this
        };
      }
      get statementCache() {
        return this._statementCache;
      }
      get sql() {
        return this._sql || (this._sql = (0, sql_template_1.makeSqlTag)((text, params, options) => this.queryAsync(text, params, { ...options, namedPlaceholders: false })));
      }
      escape(value) {
        return (0, utils_1.escape)(value, const_1.default.PROTOCOL_VERSION20);
      }
      async _acquireStatement(nativeTx, sql) {
        if (this._statementCache) {
          const cached = this._statementCache.get(sql);
          if (cached) {
            this._statementCache.delete(sql);
            if (cached.isValid) {
              return cached;
            }
          }
        }
        const stmt = await this.attachment.prepare(nativeTx, sql);
        if (this.attachment.client && typeof this.attachment.client.statusAction === "function") {
          await this.attachment.client.statusAction(async (status) => {
            const inMeta = stmt.inMetadata;
            if (inMeta) {
              const count = inMeta.getCountSync(status);
              const descs = [];
              for (let i = 0; i < count; i++) {
                descs.push({
                  type: inMeta.getTypeSync(status, i),
                  subType: inMeta.getSubTypeSync(status, i),
                  charSet: inMeta.getCharSetSync(status, i)
                });
              }
              stmt._inDescriptors = descs;
            }
            const outMeta = stmt.outMetadata;
            if (outMeta) {
              const count = outMeta.getCountSync(status);
              const descs = [];
              let hasBlobs = false;
              for (let i = 0; i < count; i++) {
                const type = outMeta.getTypeSync(status, i);
                if (type === 520) {
                  hasBlobs = true;
                }
                descs.push({
                  type,
                  subType: outMeta.getSubTypeSync(status, i),
                  charSet: outMeta.getCharSetSync(status, i),
                  alias: outMeta.getAliasSync(status, i)
                });
              }
              stmt._outDescriptors = descs;
              stmt._hasOutputBlobs = hasBlobs;
            }
          });
        }
        return stmt;
      }
      async _releaseStatement(sql, stmt, canCache) {
        if (!stmt || !stmt.isValid) {
          return;
        }
        if (canCache && this._statementCache && this._statementCacheSize > 0 && !this._statementCache.has(sql)) {
          this._statementCache.set(sql, stmt);
          while (this._statementCache.size > this._statementCacheSize) {
            const oldestKey = this._statementCache.keys().next().value;
            const oldest = this._statementCache.get(oldestKey);
            this._statementCache.delete(oldestKey);
            if (oldest && oldest.isValid) {
              try {
                await oldest.dispose();
              } catch {
              }
            }
          }
          return;
        }
        try {
          await stmt.dispose();
        } catch {
        }
      }
      async _clearStatementCache() {
        if (!this._statementCache)
          return;
        const statements = Array.from(this._statementCache.values());
        this._statementCache.clear();
        for (const stmt of statements) {
          if (stmt && stmt.isValid) {
            try {
              await stmt.dispose();
            } catch {
            }
          }
        }
      }
      transaction(options, callback) {
        return this.startTransaction(options, callback);
      }
      startTransaction(options, callback) {
        if (typeof options === "function") {
          callback = options;
          options = void 0;
        }
        const wireOnly = (0, utils_1.wireOnlyTransactionOptions)(options);
        if (wireOnly.length) {
          const err = new Error(wireOnly.join(", ") + " not supported by the native backend; use the wire backend");
          process.nextTick(() => {
            if (callback)
              callback(err);
          });
          return this;
        }
        const txOpts = mapTransactionOptions(options);
        const diagStart = (0, diagnostics_1.hasTransactionSubscribers)() ? (0, diagnostics_1.nowMs)() : 0;
        this.attachment.startTransaction(txOpts).then((nativeTx) => {
          const tx = new NativeTransaction(this, nativeTx);
          (0, diagnostics_1.publishTransaction)("start", diagStart, this.options, tx, options);
          this.emit("transaction", options);
          if (callback)
            callback(void 0, tx);
        }).catch((err) => {
          const e = (0, callback_1.toError)(err);
          (0, diagnostics_1.publishTransaction)("start", diagStart, this.options, void 0, options, e);
          if (callback)
            callback(e);
        });
        return this;
      }
      query(query, params, callback, options) {
        if (typeof params === "function") {
          options = callback;
          callback = params;
          params = void 0;
        }
        this.startTransaction((err, tx) => {
          if (err || !tx) {
            if (callback)
              callback(err);
            return;
          }
          tx.query(query, params, (qErr, res) => {
            if (qErr) {
              tx.rollback(() => callback && callback(qErr));
              return;
            }
            tx.commit((cErr) => {
              if (callback)
                callback(cErr, res);
            });
          }, options);
        });
        return this;
      }
      execute(query, params, callback, options) {
        if (typeof params === "function") {
          options = callback;
          callback = params;
          params = void 0;
        }
        this.startTransaction((err, tx) => {
          if (err || !tx) {
            if (callback)
              callback(err);
            return;
          }
          tx.execute(query, params, (qErr, res) => {
            if (qErr) {
              tx.rollback(() => callback && callback(qErr));
              return;
            }
            tx.commit((cErr) => {
              if (callback)
                callback(cErr, res);
            });
          }, options);
        });
        return this;
      }
      executeBatch(query, rows, callback, options) {
        this.startTransaction((err, tx) => {
          if (err || !tx) {
            if (callback)
              callback(err);
            return;
          }
          tx.executeBatch(query, rows, (bErr, res) => {
            if (bErr) {
              tx.rollback(() => callback && callback(bErr));
              return;
            }
            tx.commit((cErr) => {
              if (callback)
                callback(cErr, res);
            });
          }, options);
        });
        return this;
      }
      sequentially(query, params, on, callback, options = {}) {
        if (typeof params === "function") {
          options = callback;
          callback = on;
          on = params;
          params = void 0;
        }
        this.startTransaction((err, tx) => {
          if (err || !tx) {
            if (callback)
              callback(err);
            return;
          }
          tx.sequentially(query, params, on, (sErr) => {
            if (sErr) {
              tx.rollback(() => callback && callback(sErr));
              return;
            }
            tx.commit((cErr) => {
              if (callback)
                callback(cErr);
            });
          }, options);
        });
        return this;
      }
      ping(timeout, callback) {
        if (typeof timeout === "function") {
          callback = timeout;
          timeout = void 0;
        }
        if (this.connection._isClosed || !this.attachment || !this.attachment.isValid) {
          const err = new Error("Connection is closed.");
          if (callback)
            callback(err);
          return this;
        }
        let timer = null;
        let settled = false;
        const finish = (err) => {
          if (settled)
            return;
          settled = true;
          if (timer)
            clearTimeout(timer);
          if (callback)
            callback(err ? (0, callback_1.toError)(err) : void 0);
        };
        if (typeof timeout === "number" && timeout > 0) {
          timer = setTimeout(() => {
            const err = new Error("Socket timeout after " + Math.floor(timeout) + "ms");
            err.code = "ETIMEDOUT";
            this.connection._isClosed = true;
            finish(err);
          }, Math.floor(timeout));
          if (timer.unref)
            timer.unref();
        }
        this.attachment.startTransaction({ accessMode: "READ_ONLY" }).then((tx) => tx.commit()).then(() => finish(), (err) => finish(err));
        return this;
      }
      cancel(kind, callback) {
        if (typeof kind === "function") {
          callback = kind;
          kind = void 0;
        }
        const forcible = kind === const_1.default.fb_cancel_abort;
        this.attachment.cancelOperation(forcible).then(() => callback && callback(), (err) => callback && callback((0, callback_1.toError)(err)));
        return this;
      }
      detach(callback, _force) {
        if (this.connection._pooled) {
          this.emit("detach", false);
          if (callback)
            callback();
          return this;
        }
        this.connection._isDetach = true;
        this.connection._isClosed = true;
        this._clearStatementCache().then(() => this.attachment.disconnect()).then(() => {
          this.emit("detach", false);
          if (callback)
            callback();
        }, (err) => {
          this.emit("detach", false);
          if (callback)
            callback((0, callback_1.toError)(err));
        });
        return this;
      }
      drop(callback) {
        this.connection._isDetach = true;
        this.connection._isClosed = true;
        this._clearStatementCache().then(() => this.attachment.dropDatabase()).then(() => {
          if (callback)
            callback();
        }, (err) => {
          if (callback)
            callback((0, callback_1.toError)(err));
        });
        return this;
      }
      queryAsync(query, params, options) {
        return (0, callback_1.fromCallback)((cb) => this.query(query, params, cb, options));
      }
      executeAsync(query, params, options) {
        return (0, callback_1.fromCallback)((cb) => this.execute(query, params, cb, options));
      }
      executeBatchAsync(query, rows, options) {
        return (0, callback_1.fromCallback)((cb) => this.executeBatch(query, rows, cb, options));
      }
      sequentiallyAsync(query, params, on, options) {
        if (typeof params === "function") {
          options = on;
          on = params;
          params = void 0;
        }
        return (0, callback_1.fromCallback)((cb) => this.sequentially(query, params, on, cb, options));
      }
      transactionAsync(options) {
        return (0, callback_1.fromCallback)((cb) => this.startTransaction(options, cb));
      }
      startTransactionAsync(options) {
        return this.transactionAsync(options);
      }
      pingAsync(timeout) {
        return (0, callback_1.fromCallback)((cb) => this.ping(timeout, cb));
      }
      /**
       * Reset the session with ALTER SESSION RESET (Firebird 4+). The callback's
       * second argument is false when the server has no session reset.
       */
      resetSession(callback) {
        (0, utils_1.resetSessionByQuery)(this, callback);
        return this;
      }
      resetSessionAsync() {
        return (0, callback_1.fromCallback)((cb) => this.resetSession(cb));
      }
      cancelAsync(kind) {
        return (0, callback_1.fromCallback)((cb) => this.cancel(kind, cb));
      }
      detachAsync(force) {
        return (0, callback_1.fromCallback)((cb) => this.detach(cb, force));
      }
      dropAsync() {
        return (0, callback_1.fromCallback)((cb) => this.drop(cb));
      }
      async withTransaction(work, options) {
        const transaction = await this.transactionAsync(options);
        try {
          const result = await work(transaction);
          await transaction.commitAsync();
          return result;
        } catch (err) {
          try {
            await transaction.rollbackAsync();
          } catch {
          }
          throw err;
        }
      }
    };
    exports2.NativeDatabase = NativeDatabase;
    function attachNative(options, callback) {
      if ((0, credentials_1.hasCredentialFunctions)(options)) {
        (0, credentials_1.resolveCredentials)(options, (err, resolved) => err ? callback(err, void 0) : attachNative(resolved, callback));
        return;
      }
      try {
        const opts = (0, uri_1.normalizeOptions)(options);
        const client = getNativeClient(opts.nativeLibrary);
        const uri = formatNativeUri(opts);
        const connectOpts = buildConnectOptions(opts);
        client.connect(uri, connectOpts).then((attachment) => {
          const db = new NativeDatabase(attachment, opts);
          callback(null, db);
          db.emit("attach", db);
        }).catch((err) => {
          callback((0, callback_1.toError)(err), void 0);
        });
      } catch (err) {
        callback((0, callback_1.toError)(err), void 0);
      }
    }
    function createNative(options, callback) {
      if ((0, credentials_1.hasCredentialFunctions)(options)) {
        (0, credentials_1.resolveCredentials)(options, (err, resolved) => err ? callback(err, void 0) : createNative(resolved, callback));
        return;
      }
      try {
        const opts = (0, uri_1.normalizeOptions)(options);
        const client = getNativeClient(opts.nativeLibrary);
        const uri = formatNativeUri(opts);
        const connectOpts = buildConnectOptions(opts);
        client.createDatabase(uri, connectOpts).then((attachment) => {
          const db = new NativeDatabase(attachment, opts);
          callback(null, db);
          db.emit("attach", db);
        }).catch((err) => {
          callback((0, callback_1.toError)(err), void 0);
        });
      } catch (err) {
        callback((0, callback_1.toError)(err), void 0);
      }
    }
    function attachOrCreateNative(options, callback) {
      if ((0, credentials_1.hasCredentialFunctions)(options)) {
        (0, credentials_1.resolveCredentials)(options, (err, resolved) => err ? callback(err, void 0) : attachOrCreateNative(resolved, callback));
        return;
      }
      attachNative(options, (err, db) => {
        if (!err && db) {
          callback(null, db);
          return;
        }
        createNative(options, callback);
      });
    }
    function dropNative(options, callback) {
      attachNative(options, (err, db) => {
        if (err || !db) {
          callback(err);
          return;
        }
        db.drop(callback);
      });
    }
    function poolNative(max, options) {
      const normalized = Object.assign({}, (0, uri_1.normalizeOptions)(options), { isPool: true, native: true });
      return new pool_1.default(attachNative, max, normalized);
    }
    exports2.native = {
      isAvailable: hasNativeDriver,
      loadDriver: loadNativeDriver,
      attach: attachNative,
      create: createNative,
      attachOrCreate: attachOrCreateNative,
      drop: dropNative,
      pool: poolNative,
      attachAsync: (options) => (0, callback_1.fromCallback)((cb) => attachNative(options, cb)),
      createAsync: (options) => (0, callback_1.fromCallback)((cb) => createNative(options, cb)),
      attachOrCreateAsync: (options) => (0, callback_1.fromCallback)((cb) => attachOrCreateNative(options, cb)),
      dropAsync: (options) => (0, callback_1.fromCallback)((cb) => dropNative(options, cb))
    };
  }
});

// node_modules/node-firebird/lib/wasm.js
var require_wasm = __commonJS({
  "node_modules/node-firebird/lib/wasm.js"(exports2) {
    "use strict";
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.wasm = exports2.WasmDatabase = exports2.WasmTransaction = exports2.WASM_MEMORY_PREFIX = void 0;
    exports2.loadWasmDriver = loadWasmDriver;
    exports2.hasWasmDriver = hasWasmDriver;
    exports2.attachWasm = attachWasm;
    exports2.createWasm = createWasm;
    exports2.attachOrCreateWasm = attachOrCreateWasm;
    exports2.dropWasm = dropWasm;
    exports2.poolWasm = poolWasm;
    var events_1 = __importDefault(require("events"));
    var fs_1 = __importDefault(require("fs"));
    var path_1 = __importDefault(require("path"));
    var callback_1 = require_callback();
    var const_1 = __importDefault(require_const());
    var utils_1 = require_utils();
    var named_params_1 = require_named_params();
    var credentials_1 = require_credentials();
    var temporal_1 = require_temporal();
    var sql_template_1 = require_sql_template();
    var xsqlvar_1 = require_xsqlvar();
    var pool_1 = __importDefault(require_pool());
    var uri_1 = require_uri();
    var diagnostics_1 = require_diagnostics();
    exports2.WASM_MEMORY_PREFIX = "memory://";
    var SQL_VARYING = 448;
    var SQL_TEXT = 452;
    var SQL_DOUBLE = 480;
    var SQL_FLOAT = 482;
    var SQL_LONG = 496;
    var SQL_SHORT = 500;
    var SQL_TIMESTAMP = 510;
    var SQL_BLOB = 520;
    var SQL_TYPE_TIME = 560;
    var SQL_TYPE_DATE = 570;
    var SQL_INT64 = 580;
    var SQL_INT128 = 32752;
    var SQL_TIMESTAMP_TZ_EX = 32748;
    var SQL_TIME_TZ_EX = 32750;
    var SQL_TIMESTAMP_TZ = 32754;
    var SQL_TIME_TZ = 32756;
    var SQL_TYPE_NAMES = {
      [SQL_VARYING]: "VARYING",
      [SQL_TEXT]: "TEXT",
      [SQL_DOUBLE]: "DOUBLE",
      [SQL_FLOAT]: "FLOAT",
      [SQL_LONG]: "LONG",
      [SQL_SHORT]: "SHORT",
      [SQL_TIMESTAMP]: "TIMESTAMP",
      [SQL_BLOB]: "BLOB",
      [SQL_TYPE_TIME]: "TIME",
      [SQL_TYPE_DATE]: "DATE",
      [SQL_INT64]: "INT64",
      [SQL_INT128]: "INT128",
      [SQL_TIMESTAMP_TZ_EX]: "TIMESTAMP_TZ_EX",
      [SQL_TIME_TZ_EX]: "TIME_TZ_EX",
      [SQL_TIMESTAMP_TZ]: "TIMESTAMP_TZ",
      [SQL_TIME_TZ]: "TIME_TZ"
    };
    var MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
    var cachedWasmModule = void 0;
    function loadWasmDriver() {
      if (cachedWasmModule !== void 0) {
        return cachedWasmModule;
      }
      const candidates = [];
      if (process.env.FIREBIRD_WASM_PATH) {
        candidates.push(process.env.FIREBIRD_WASM_PATH);
      }
      candidates.push("firebird-wasm");
      for (const candidate of candidates) {
        try {
          const mod = require(candidate);
          if (mod && typeof mod.FirebirdBrowser === "function") {
            cachedWasmModule = mod;
            return mod;
          }
        } catch {
        }
      }
      cachedWasmModule = null;
      return null;
    }
    function hasWasmDriver() {
      return loadWasmDriver() !== null;
    }
    function requireWasmDriver() {
      const mod = loadWasmDriver();
      if (!mod) {
        throw new Error('Optional WebAssembly engine "firebird-wasm" is not installed. Install it with: npm install firebird-wasm');
      }
      return mod;
    }
    var engines = /* @__PURE__ */ new Map();
    var engineSeq = 0;
    function resolveTarget(opts) {
      let db = opts.database || opts.filename || exports2.WASM_MEMORY_PREFIX;
      if (db.startsWith(exports2.WASM_MEMORY_PREFIX)) {
        return { key: db };
      }
      if (db.startsWith("file://")) {
        db = new URL(db).pathname;
      }
      const file = path_1.default.resolve(db);
      return { key: "file:" + file, file };
    }
    function ioError(message) {
      const err = new Error(message);
      err.gdscode = 335544344;
      return err;
    }
    function persistMode(opts) {
      const mode = opts.wasmPersist || "commit";
      if (mode !== "commit" && mode !== "detach" && mode !== "manual") {
        throw new Error("Invalid wasmPersist option: " + mode + ' (expected "commit", "detach" or "manual")');
      }
      return mode;
    }
    async function openEngine(opts, mode) {
      const mod = requireWasmDriver();
      const { key, file } = resolveTarget(opts);
      const existing = engines.get(key);
      if (existing && !existing.closed) {
        if (mode === "create") {
          throw ioError("Database " + (file || key) + " already exists (it is open in this process)");
        }
        existing.refs++;
        return existing;
      }
      let seed;
      if (file) {
        const exists = fs_1.default.existsSync(file);
        if (exists && mode === "create") {
          throw ioError("Database " + file + " already exists");
        }
        if (!exists && mode === "attach") {
          throw ioError('I/O error during "open" operation for file "' + file + '": file does not exist');
        }
        if (exists) {
          const bytes = fs_1.default.readFileSync(file);
          seed = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        }
      }
      const userOpts = opts.wasmOptions || {};
      const fbOptions = {
        ...userOpts,
        // Binary BLOBs as bytes rather than base64; everything else is
        // converted by this adapter to node-firebird's own conventions.
        types: { ...userOpts.types, binary: true }
      };
      if (seed) {
        fbOptions.loadDataDir = seed;
      }
      const engineName = file ? `${exports2.WASM_MEMORY_PREFIX}node-firebird-${process.pid}-${++engineSeq}` : key;
      const fb = new mod.FirebirdBrowser(engineName, fbOptions);
      let zoneRegions = true;
      try {
        await fb.query("SELECT 1 FROM RDB$DATABASE");
        try {
          await fb.query("SELECT RDB$TIME_ZONE_UTIL.DATABASE_VERSION() FROM RDB$DATABASE");
        } catch {
          zoneRegions = false;
        }
      } catch (err) {
        try {
          await fb.close();
        } catch {
        }
        throw err;
      }
      const entry = {
        key,
        fb,
        refs: 1,
        file,
        persistMode: persistMode(opts),
        persistChain: Promise.resolve(),
        paramTypes: /* @__PURE__ */ new Map(),
        writeLock: { held: false, waiters: [] },
        searchPath: null,
        zoneRegions,
        closed: false
      };
      engines.set(key, entry);
      if (file && !seed) {
        await persistEngine(entry);
      }
      return entry;
    }
    var DEFAULT_LOCK_TIMEOUT = 1e4;
    function lockConflict(timeoutMs) {
      const err = new Error("lock conflict on no wait transaction: another read-write transaction on this embedded WASM database is still open after " + timeoutMs + " ms (wasmLockTimeout). Writers take turns; commit or roll back the open transaction, or do this write inside it.");
      err.gdscode = 335544345;
      err.code = "ELOCKED";
      return err;
    }
    function acquireWriteLock(entry, timeoutMs) {
      const lock = entry.writeLock;
      let released = false;
      const release = () => {
        if (released)
          return;
        released = true;
        const next = lock.waiters.shift();
        if (next)
          next();
        else
          lock.held = false;
      };
      if (!lock.held) {
        lock.held = true;
        return Promise.resolve(release);
      }
      if (timeoutMs <= 0) {
        return Promise.reject(lockConflict(0));
      }
      return new Promise((resolve, reject) => {
        const grant = () => {
          clearTimeout(timer);
          resolve(release);
        };
        const timer = setTimeout(() => {
          const i = lock.waiters.indexOf(grant);
          if (i >= 0)
            lock.waiters.splice(i, 1);
          reject(lockConflict(timeoutMs));
        }, timeoutMs);
        lock.waiters.push(grant);
      });
    }
    function persistEngine(entry) {
      if (!entry.file || entry.closed) {
        return entry.persistChain;
      }
      const file = entry.file;
      entry.persistChain = entry.persistChain.catch(() => void 0).then(async () => {
        const bytes = await entry.fb.dumpDataDir();
        const tmp = file + "." + process.pid + ".tmp";
        await fs_1.default.promises.writeFile(tmp, bytes);
        await fs_1.default.promises.rename(tmp, file);
      });
      return entry.persistChain;
    }
    async function releaseEngine(entry, drop) {
      if (entry.closed) {
        return;
      }
      entry.refs--;
      if (entry.refs > 0 && !drop) {
        return;
      }
      if (!drop && entry.persistMode !== "manual") {
        await persistEngine(entry);
      } else {
        await entry.persistChain.catch(() => void 0);
      }
      entry.closed = true;
      if (engines.get(entry.key) === entry) {
        engines.delete(entry.key);
      }
      await entry.fb.close();
      if (drop && entry.file) {
        await fs_1.default.promises.rm(entry.file, { force: true });
      }
    }
    function pad(n, width = 2) {
      return String(n).padStart(width, "0");
    }
    function isTimeZoneType(type) {
      return type === SQL_TIMESTAMP_TZ || type === SQL_TIMESTAMP_TZ_EX || type === SQL_TIME_TZ || type === SQL_TIME_TZ_EX;
    }
    function temporalTarget(type) {
      switch (type) {
        case SQL_TYPE_DATE:
          return "DATE";
        case SQL_TYPE_TIME:
          return "TIME";
        case SQL_TIMESTAMP:
          return "TIMESTAMP";
        case SQL_TIME_TZ:
        case SQL_TIME_TZ_EX:
          return "TIME_TZ";
        case SQL_TIMESTAMP_TZ:
        case SQL_TIMESTAMP_TZ_EX:
          return "TIMESTAMP_TZ";
        default:
          return "OTHER";
      }
    }
    function formatDateParam(d, type) {
      if (isTimeZoneType(type)) {
        const iso = d.toISOString();
        const t = iso.indexOf("T");
        const time2 = iso.slice(t + 1, -1) + " UTC";
        return type === SQL_TIME_TZ || type === SQL_TIME_TZ_EX ? time2 : iso.slice(0, t) + " " + time2;
      }
      const date = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
      const time = pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds()) + "." + pad(d.getMilliseconds(), 3);
      if (type === SQL_TYPE_DATE)
        return date;
      if (type === SQL_TYPE_TIME)
        return time;
      return date + " " + time;
    }
    function parseDateParts(text) {
      if ((text.length === 10 || text.length === 24) && text.charCodeAt(4) === 45 && text.charCodeAt(0) !== 48) {
        const y2 = +text.slice(0, 4);
        const mo2 = +text.slice(5, 7) - 1;
        const d2 = +text.slice(8, 10);
        if (text.length === 10)
          return new Date(y2, mo2, d2);
        return new Date(y2, mo2, d2, +text.slice(11, 13), +text.slice(14, 16), +text.slice(17, 19), +text.slice(20, 23));
      }
      const m = /^(?:(-?\d{4,})-(\d{2})-(\d{2}))?[T ]?(?:(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,4}))?)?$/.exec(text);
      if (!m)
        return text;
      const [, y, mo, d, h, mi, s, frac] = m;
      const ms = frac ? Math.floor(Number(frac.padEnd(4, "0")) / 10) : 0;
      if (y === void 0) {
        return new Date(1970, 0, 1, Number(h), Number(mi), Number(s), ms);
      }
      const date = new Date(Number(y), Number(mo) - 1, Number(d), Number(h || 0), Number(mi || 0), Number(s || 0), ms);
      if (Number(y) < 100)
        date.setFullYear(Number(y));
      return date;
    }
    var zoneFormats = /* @__PURE__ */ new Map();
    function zoneFormat(zone) {
      let fmt = zoneFormats.get(zone);
      if (fmt === void 0) {
        try {
          fmt = new Intl.DateTimeFormat("en-US", {
            timeZone: zone,
            hourCycle: "h23",
            year: "numeric",
            month: "numeric",
            day: "numeric",
            hour: "numeric",
            minute: "numeric",
            second: "numeric"
          });
        } catch {
          fmt = null;
        }
        zoneFormats.set(zone, fmt);
      }
      return fmt;
    }
    function zoneOffset(zone, ms) {
      const m = /^([+-])(\d{1,2}):?(\d{2})$/.exec(zone);
      if (m) {
        const off = (Number(m[2]) * 60 + Number(m[3])) * 6e4;
        return m[1] === "-" ? -off : off;
      }
      if (zone === "UTC" || zone === "GMT")
        return 0;
      const fmt = zoneFormat(zone);
      if (!fmt)
        return null;
      const p = {};
      for (const part of fmt.formatToParts(new Date(ms))) {
        if (part.type !== "literal" && part.type !== "era")
          p[part.type] = Number(part.value);
      }
      const wall = /* @__PURE__ */ new Date(0);
      wall.setUTCFullYear(p.year, p.month - 1, p.day);
      wall.setUTCHours(p.hour, p.minute, p.second, 0);
      return wall.getTime() - (ms - (ms % 1e3 + 1e3) % 1e3);
    }
    function wallToInstant(wall, zone) {
      const first = zoneOffset(zone, wall);
      if (first === null)
        return null;
      const guess = wall - first;
      const second = zoneOffset(zone, guess);
      return second === null || second === first ? guess : wall - second;
    }
    function parseZoned(text, zoneRegions) {
      const m = /^(?:(-?\d{4,})-(\d{2})-(\d{2})[T ])?(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,4}))? (\S+)$/.exec(text);
      if (!m)
        return text;
      const [, y, mo, d, h, mi, s, frac, zone] = m;
      const ms = frac ? Math.floor(Number(frac.padEnd(4, "0")) / 10) : 0;
      const wall = /* @__PURE__ */ new Date(0);
      wall.setUTCFullYear(y === void 0 ? 2020 : Number(y), y === void 0 ? 0 : Number(mo) - 1, y === void 0 ? 1 : Number(d));
      wall.setUTCHours(Number(h), Number(mi), Number(s), ms);
      const instant = zoneRegions || /^[+-]/.test(zone) ? wallToInstant(wall.getTime(), zone) : wall.getTime();
      if (instant === null)
        return text;
      if (y !== void 0)
        return new Date(instant);
      const day = 864e5;
      return new Date(((instant - Date.UTC(2020, 0, 1)) % day + day) % day);
    }
    function wantsDateString(kind, options) {
      const ds = options && options.dateStrings;
      if (!ds)
        return false;
      if (ds === true)
        return true;
      return Array.isArray(ds) && ds.some((t) => String(t).toUpperCase() === kind);
    }
    function convertNumeric(value, type, mode) {
      if (mode === "string") {
        return typeof value === "string" ? value : String(value);
      }
      if (typeof value === "number") {
        return value;
      }
      const text = String(value);
      if (mode === "lossy" && type !== SQL_INT128) {
        return Number(text);
      }
      const digits = text.replace(/[-.]/g, "");
      try {
        if (BigInt(digits) <= MAX_SAFE)
          return Number(text);
      } catch {
      }
      return text;
    }
    function temporalConverter(type, zoneRegions) {
      const T = (0, temporal_1.requireTemporal)();
      const guard = (fn) => (v) => {
        if (typeof v !== "string")
          return v;
        try {
          return fn(v);
        } catch {
          return v;
        }
      };
      switch (type) {
        case SQL_TYPE_DATE:
          return guard((v) => T.PlainDate.from(v));
        case SQL_TYPE_TIME:
          return guard((v) => T.PlainTime.from(v));
        case SQL_TIMESTAMP:
          return guard((v) => T.PlainDateTime.from(v.replace(" ", "T")));
        case SQL_TIMESTAMP_TZ:
        case SQL_TIMESTAMP_TZ_EX:
          return guard((v) => {
            const m = /^(\S+)[T ](\S+) (\S+)$/.exec(v);
            if (!m)
              return v;
            const zone = zoneRegions || /^[+-]/.test(m[3]) ? m[3] : "UTC";
            return T.PlainDateTime.from(m[1] + "T" + m[2]).toZonedDateTime(zone, { disambiguation: "earlier" });
          });
        default:
          return null;
      }
    }
    function buildConverters(fields, options, zoneRegions) {
      const mode = options && options.numericMode || const_1.default.NUMERIC_MODE_LOSSY;
      const temporal = (0, temporal_1.wantsTemporal)(options);
      return fields.map((f) => {
        const type = f.type;
        if (temporal) {
          switch (type) {
            case SQL_TYPE_DATE:
            case SQL_TYPE_TIME:
            case SQL_TIMESTAMP:
              if (wantsDateString(type === SQL_TYPE_DATE ? "DATE" : type === SQL_TYPE_TIME ? "TIME" : "TIMESTAMP", options))
                break;
              return temporalConverter(type, zoneRegions);
            case SQL_TIMESTAMP_TZ:
            case SQL_TIMESTAMP_TZ_EX:
            case SQL_TIME_TZ:
            case SQL_TIME_TZ_EX:
              return temporalConverter(type, zoneRegions);
          }
        }
        switch (type) {
          case SQL_SHORT:
          case SQL_LONG:
          case SQL_INT64:
          case SQL_INT128:
            if (type !== SQL_INT128 && !f.scale && mode === "lossy") {
              return (v) => typeof v === "number" ? v : Number(v);
            }
            return (v) => convertNumeric(v, type, mode);
          case SQL_TYPE_DATE:
            return wantsDateString("DATE", options) ? null : (v) => parseDateParts(v);
          case SQL_TYPE_TIME:
            return wantsDateString("TIME", options) ? null : (v) => parseDateParts(v);
          case SQL_TIMESTAMP:
            return wantsDateString("TIMESTAMP", options) ? (v) => String(v).replace("T", " ") : (v) => parseDateParts(v);
          case SQL_TIMESTAMP_TZ:
          case SQL_TIMESTAMP_TZ_EX:
          case SQL_TIME_TZ:
          case SQL_TIME_TZ_EX:
            return (v) => typeof v === "string" ? parseZoned(v, zoneRegions) : v;
          case SQL_BLOB:
            if (f.subType === 1)
              return null;
            return (v) => v instanceof Uint8Array ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : v;
          default:
            return null;
        }
      });
    }
    function transformKey(rawKey, lowercaseKeys, transformFn) {
      let key = lowercaseKeys ? rawKey.toLowerCase() : rawKey;
      if (transformFn) {
        try {
          key = transformFn(key);
        } catch {
        }
      }
      return key;
    }
    function shapeRows(result, asObject, options, queryOptions, zoneRegions) {
      const fields = result.fields || [];
      const rawRows = result.rows || [];
      const converters = buildConverters(fields, queryOptions && (queryOptions.dateStrings !== void 0 || queryOptions.temporal !== void 0) ? {
        ...options,
        ...queryOptions.dateStrings !== void 0 ? { dateStrings: queryOptions.dateStrings } : null,
        ...queryOptions.temporal !== void 0 ? { temporal: queryOptions.temporal } : null
      } : options, zoneRegions);
      const lowercaseKeys = Boolean(options && options.lowercase_keys);
      const transformFn = (0, xsqlvar_1.resolveKeyTransform)(queryOptions, options);
      const keys = fields.map((f) => transformKey(f.name, lowercaseKeys, transformFn));
      const out = [];
      for (let r = 0; r < rawRows.length; r++) {
        const raw = rawRows[r];
        const row = asObject ? {} : [];
        for (let i = 0; i < fields.length; i++) {
          let v = raw[i];
          if (v !== null && v !== void 0) {
            const conv = converters[i];
            if (conv)
              v = conv(v);
          } else {
            v = null;
          }
          if (asObject)
            (0, xsqlvar_1.setCell)(row, keys[i], v);
          else
            row[i] = v;
        }
        out.push(row);
      }
      return out;
    }
    function describeWasmFields(fields) {
      return fields.map((f) => ({
        alias: f.name,
        field: f.name,
        type: f.type,
        typeName: SQL_TYPE_NAMES[f.type] || f.typeName,
        subType: f.subType,
        scale: f.scale,
        length: f.length,
        nullable: f.nullable
      }));
    }
    function leadingWords(sql) {
      const stripped = sql.replace(/^(?:\s+|--[^\n]*\n?|\/\*[\s\S]*?\*\/)*/, "");
      return stripped.slice(0, 32).toUpperCase();
    }
    function classify(sql) {
      const head = leadingWords(sql);
      if (/^(SELECT|WITH)\b/.test(head))
        return "select";
      if (/^(INSERT|UPDATE|DELETE|MERGE)\b/.test(head))
        return "dml";
      if (/^EXECUTE\s+PROCEDURE\b/.test(head))
        return "procedure";
      if (/^EXECUTE\s+BLOCK\b/.test(head))
        return "block";
      return "other";
    }
    function hasReturning(sql) {
      return /\bRETURNING\b/i.test(sql);
    }
    function normalizeWasmError(err, sql) {
      const mod = loadWasmDriver();
      const e = (0, callback_1.toError)(err);
      if (sql && typeof e.message === "string") {
        const head = /^Firebird \w+ failed for: /.exec(e.message);
        if (head && e.message.startsWith(head[0] + sql)) {
          const rest = e.message.slice(head[0].length + sql.length);
          const tail = /^(?: \(code \d+\))?: (?:fb_\w+: )?/.exec(rest);
          if (tail)
            e.message = rest.slice(tail[0].length);
        }
      }
      if (mod && typeof mod.parseFirebirdError === "function" && e.gdscode === void 0) {
        try {
          const details = mod.parseFirebirdError(err, sql);
          if (details.gdscode !== void 0)
            e.gdscode = details.gdscode;
          if (details.sqlcode !== void 0)
            e.sqlcode = details.sqlcode;
          if (details.sqlState !== void 0)
            e.sqlState = details.sqlState;
        } catch {
        }
      }
      return e;
    }
    function isNoWait(options) {
      const isoArray = !options ? void 0 : Array.isArray(options) ? options : options.isolation;
      return Boolean(isoArray && isoArray.includes(const_1.default.isc_tpb_nowait));
    }
    function mayWrite(sql) {
      return classify(sql) !== "select" || /\bWITH\s+LOCK\b|\bFOR\s+UPDATE\b/i.test(sql);
    }
    function mapTransactionOptions(options) {
      if (!options) {
        return {};
      }
      const isoArray = Array.isArray(options) ? options : options.isolation;
      const readOnly = !Array.isArray(options) && Boolean(options.readOnly);
      const result = {};
      if (readOnly || isoArray && isoArray.includes(const_1.default.isc_tpb_read)) {
        result.readOnly = true;
      }
      if (isoArray) {
        if (isoArray.includes(const_1.default.isc_tpb_consistency)) {
          result.isolationLevel = "SNAPSHOT_TABLE_STABILITY";
        } else if (isoArray.includes(const_1.default.isc_tpb_concurrency)) {
          result.isolationLevel = "SNAPSHOT";
        } else if (isoArray.includes(const_1.default.isc_tpb_read_committed)) {
          result.isolationLevel = "READ_COMMITTED";
        }
      }
      return result;
    }
    var ROLLBACK = /* @__PURE__ */ Symbol("node-firebird-wasm-rollback");
    async function openWasmTransaction(fb, wasmTxOpts) {
      let release;
      const gate = new Promise((resolve, reject) => {
        release = (commit) => commit ? resolve() : reject(ROLLBACK);
      });
      let started;
      const ready = new Promise((resolve) => started = resolve);
      const done = fb.transaction(async (tx2) => {
        started(tx2);
        await gate;
      }, wasmTxOpts);
      const tx = await Promise.race([ready, done.then(() => {
        throw new Error("Transaction ended before it started");
      })]);
      return {
        tx,
        finish: async (commit) => {
          release(commit);
          try {
            await done;
          } catch (err) {
            if (err !== ROLLBACK)
              throw err;
          }
        }
      };
    }
    async function runStatement(executor, db, query, params, asObject, options) {
      await db._applySearchPath();
      const { sql, values } = await db._prepareParams(query, params, options);
      const kind = classify(sql);
      const withMeta = Boolean(options && options.withMeta);
      try {
        if (kind === "dml" && !hasReturning(sql) || kind === "other") {
          const res = executor === db._fb() ? await executor.transaction((tx) => tx.exec(sql, values)) : await executor.exec(sql, values);
          const affected = Array.isArray(res) ? res.reduce((n, r) => n + (r && r.affectedRows ? r.affectedRows : 0), 0) : res && res.affectedRows || 0;
          if (kind === "other")
            db._paramTypes().clear();
          const value2 = withMeta ? { rows: [], fields: [], affectedRows: affected, warnings: [] } : void 0;
          return { value: value2, rows: affected, isSelect: false, wrote: true };
        }
        const result = await executor.query(sql, values, { rowMode: "array" });
        const rows = shapeRows(result, asObject, db.options, options, db._zoneRegions());
        const isSelect = kind === "select" || kind === "block";
        let value;
        if (withMeta) {
          value = {
            rows,
            fields: describeWasmFields(result.fields || []),
            affectedRows: isSelect ? rows.length : result.affectedRows ?? rows.length,
            warnings: []
          };
        } else if (isSelect) {
          value = rows;
        } else if (rows.length === 0) {
          value = (result.fields || []).length ? asObject ? {} : [] : void 0;
        } else {
          value = rows.length === 1 ? rows[0] : rows;
        }
        return { value, rows: rows.length, isSelect, wrote: !isSelect || kind === "block" };
      } catch (err) {
        throw normalizeWasmError(err, sql);
      }
    }
    var WasmTransaction = class {
      constructor(db, open2, wasmTxOpts, release) {
        this._finished = false;
        this._wrote = false;
        this._savepointDepth = 0;
        this._release = release;
        this.db = db;
        this.connection = db.connection;
        this._open = open2;
        this._wasmTxOpts = wasmTxOpts;
      }
      /** The underlying `firebird-wasm` transaction. */
      get wasmTransaction() {
        return this._open.tx;
      }
      get sql() {
        return this._sql || (this._sql = (0, sql_template_1.makeSqlTag)((text, params, options) => this.queryAsync(text, params, { ...options, namedPlaceholders: false })));
      }
      _assertOpen() {
        if (this._finished) {
          throw new Error("Transaction is already finished");
        }
      }
      async _runQuery(query, params, asObject, options) {
        const diagStart = (0, diagnostics_1.hasQuerySubscribers)() ? (0, diagnostics_1.publishQueryStart)(query, params, this.db.options, this, false) : 0;
        try {
          this._assertOpen();
          const res = await runStatement(this._open.tx, this.db, query, params, asObject, options);
          if (res.wrote)
            this._wrote = true;
          (0, diagnostics_1.publishQueryEnd)(diagStart, query, params, this.db.options, this, res.rows, res.isSelect, false);
          return res.value;
        } catch (err) {
          const e = (0, callback_1.toError)(err);
          (0, diagnostics_1.publishQueryError)(diagStart, query, params, this.db.options, this, e, false);
          throw e;
        }
      }
      query(query, params, callback, options) {
        if (typeof params === "function") {
          options = callback;
          callback = params;
          params = void 0;
        }
        this._runQuery(query, params, true, options).then((res) => callback && callback(void 0, res), (err) => callback && callback((0, callback_1.toError)(err)));
      }
      execute(query, params, callback, options) {
        if (typeof params === "function") {
          options = callback;
          callback = params;
          params = void 0;
        }
        this._runQuery(query, params, false, options).then((res) => callback && callback(void 0, res), (err) => callback && callback((0, callback_1.toError)(err)));
      }
      executeBatch(query, rows, callback, options) {
        this.executeBatchAsync(query, rows, options).then((res) => callback && callback(void 0, res), (err) => callback && callback((0, callback_1.toError)(err)));
      }
      async executeBatchAsync(query, rows, _options) {
        const diagStart = (0, diagnostics_1.hasQuerySubscribers)() ? (0, diagnostics_1.publishQueryStart)(query, rows, this.db.options, this, true) : 0;
        try {
          this._assertOpen();
          if (!Array.isArray(rows)) {
            throw new Error("executeBatch expects an array of parameter rows");
          }
          if (rows.length > 0) {
            const bound = rows.map((r) => this.db._bindParams(query, r, void 0));
            const sql = bound[0].sql;
            const values = bound.map((b) => b.values);
            if (bound.some((b) => b.dates))
              await this.db._formatDates(sql, values);
            try {
              await this._open.tx.execBatch(sql, values);
            } catch (err) {
              throw normalizeWasmError(err, sql);
            }
            this._wrote = true;
          }
          (0, diagnostics_1.publishQueryEnd)(diagStart, query, rows, this.db.options, this, rows.length, false, true);
          return {
            recordCount: rows.length,
            updateCounts: rows.map(() => 1),
            errors: [],
            errorRecordNumbers: [],
            success: true
          };
        } catch (err) {
          const e = (0, callback_1.toError)(err);
          (0, diagnostics_1.publishQueryError)(diagStart, query, rows, this.db.options, this, e, true);
          throw e;
        }
      }
      sequentially(query, params, on, callback, options = {}) {
        if (typeof params === "function") {
          options = callback;
          callback = on;
          on = params;
          params = void 0;
        }
        const asObject = typeof options === "boolean" ? !options : options?.asObject !== false;
        const queryOpts = typeof options === "object" ? options : void 0;
        (async () => {
          const rows = await this._runQuery(query, params, asObject, queryOpts);
          const list = Array.isArray(rows) ? rows : rows === void 0 ? [] : [rows];
          for (let idx = 0; idx < list.length; idx++) {
            if (on.length >= 4) {
              await new Promise((resolve, reject) => {
                on(list[idx], idx, [], (err) => err ? reject(err) : resolve());
              });
            } else {
              on(list[idx], idx);
            }
          }
        })().then(() => callback && callback(), (err) => callback && callback((0, callback_1.toError)(err)));
        return this.db;
      }
      _end(kind, callback) {
        const diagStart = (0, diagnostics_1.hasTransactionSubscribers)() ? (0, diagnostics_1.nowMs)() : 0;
        const commit = kind === "commit" || kind === "commitRetaining";
        const retaining = kind === "commitRetaining" || kind === "rollbackRetaining";
        (async () => {
          this._assertOpen();
          this._finished = true;
          try {
            await this._open.finish(commit);
            if (commit && this._wrote) {
              this._wrote = false;
              await this.db._afterCommit();
            }
            if (retaining) {
              this._open = await openWasmTransaction(this.db._fb(), this._wasmTxOpts);
              this._finished = false;
            }
          } finally {
            if (this._finished && this._release) {
              this._release();
              this._release = void 0;
            }
          }
        })().then(() => {
          (0, diagnostics_1.publishTransaction)(kind, diagStart, this.db.options, this);
          if (callback)
            callback();
        }, (err) => {
          const e = normalizeWasmError(err);
          (0, diagnostics_1.publishTransaction)(kind, diagStart, this.db.options, this, void 0, e);
          if (callback)
            callback(e);
        });
      }
      commit(callback) {
        this._end("commit", callback);
      }
      commitRetaining(callback) {
        this._end("commitRetaining", callback);
      }
      rollback(callback) {
        this._end("rollback", callback);
      }
      rollbackRetaining(callback) {
        this._end("rollbackRetaining", callback);
      }
      queryAsync(query, params, options) {
        return (0, callback_1.fromCallback)((cb) => this.query(query, params, cb, options));
      }
      executeAsync(query, params, options) {
        return (0, callback_1.fromCallback)((cb) => this.execute(query, params, cb, options));
      }
      sequentiallyAsync(query, params, on, options) {
        if (typeof params === "function") {
          options = on;
          on = params;
          params = void 0;
        }
        return (0, callback_1.fromCallback)((cb) => this.sequentially(query, params, on, cb, options));
      }
      commitAsync() {
        return (0, callback_1.fromCallback)((cb) => this.commit(cb));
      }
      commitRetainingAsync() {
        return (0, callback_1.fromCallback)((cb) => this.commitRetaining(cb));
      }
      rollbackAsync() {
        return (0, callback_1.fromCallback)((cb) => this.rollback(cb));
      }
      rollbackRetainingAsync() {
        return (0, callback_1.fromCallback)((cb) => this.rollbackRetaining(cb));
      }
      async savepoint(work) {
        if (typeof work !== "function") {
          throw new Error("savepoint(work) expects a function");
        }
        const name = "NF_SP_" + ++this._savepointDepth;
        try {
          await this.queryAsync("SAVEPOINT " + name);
          let result;
          try {
            result = await work(this);
          } catch (err) {
            try {
              await this.queryAsync("ROLLBACK TO SAVEPOINT " + name);
              await this.queryAsync("RELEASE SAVEPOINT " + name);
            } catch (rollbackErr) {
              if (err && typeof err === "object") {
                err.savepointRollbackError = rollbackErr;
              }
            }
            throw err;
          }
          await this.queryAsync("RELEASE SAVEPOINT " + name);
          return result;
        } finally {
          this._savepointDepth--;
        }
      }
      withSavepoint(work) {
        return this.savepoint(work);
      }
    };
    exports2.WasmTransaction = WasmTransaction;
    var WasmDatabase = class extends events_1.default.EventEmitter {
      constructor(entry, options) {
        super();
        this._entry = entry;
        this.options = options || {};
        const self = this;
        this.connection = {
          _isClosed: false,
          _isDetach: false,
          _pooled: Boolean(options && options.isPool),
          _pending: [],
          _socket: {
            get destroyed() {
              return self.connection._isClosed || self._entry.closed;
            }
          },
          options: this.options,
          accept: { protocolVersion: const_1.default.PROTOCOL_VERSION20 },
          db: this
        };
      }
      /** The underlying `firebird-wasm` `FirebirdBrowser` engine instance. */
      get wasmDatabase() {
        return this._entry.fb;
      }
      /** Absolute path of the backing `.fdb` file, or `undefined` for `memory://`. */
      get file() {
        return this._entry.file;
      }
      get sql() {
        return this._sql || (this._sql = (0, sql_template_1.makeSqlTag)((text, params, options) => this.queryAsync(text, params, { ...options, namedPlaceholders: false })));
      }
      escape(value) {
        return (0, utils_1.escape)(value, const_1.default.PROTOCOL_VERSION20);
      }
      _fb() {
        if (this.connection._isClosed || this._entry.closed) {
          throw new Error("Connection is closed.");
        }
        return this._entry.fb;
      }
      _lockTimeout(txOptions) {
        if (isNoWait(txOptions))
          return 0;
        const t = this.options && this.options.wasmLockTimeout;
        return typeof t === "number" && t >= 0 ? t : DEFAULT_LOCK_TIMEOUT;
      }
      _zoneRegions() {
        return this._entry.zoneRegions;
      }
      /** Point the shared engine session at this connection's search path. */
      async _applySearchPath() {
        const wanted = (0, utils_1.buildSchemaSearchPath)(this.options);
        const entry = this._entry;
        if (wanted === entry.searchPath)
          return;
        try {
          await entry.fb.query("SET SEARCH_PATH TO " + (wanted || "PUBLIC"));
        } catch (err) {
          throw normalizeWasmError(err);
        }
        entry.searchPath = wanted;
        entry.paramTypes.clear();
      }
      _paramTypes() {
        return this._entry.paramTypes;
      }
      async _afterCommit() {
        if (this._entry.persistMode === "commit") {
          await persistEngine(this._entry);
        }
      }
      /** Resolve named placeholders; `dates` lists the positions holding a Date. */
      _bindParams(query, params, options) {
        const useNamed = options && options.namedPlaceholders !== void 0 ? Boolean(options.namedPlaceholders) : Boolean(this.options && this.options.namedPlaceholders);
        let sql = query;
        let values;
        if (useNamed && params && typeof params === "object" && !Array.isArray(params)) {
          const parsed = (0, named_params_1.parseNamedPlaceholders)(query);
          if (parsed.names) {
            sql = parsed.sql;
            values = parsed.names.map((n) => params[n]);
          } else {
            values = [];
          }
        } else if (params === void 0 || params === null) {
          values = [];
        } else {
          values = Array.isArray(params) ? params.slice() : [params];
        }
        let dates = false;
        for (let i = 0; i < values.length; i++) {
          const v = values[i];
          if (v === void 0)
            values[i] = null;
          else if (v instanceof Date || (0, temporal_1.temporalKind)(v))
            dates = true;
        }
        return { sql, values, dates };
      }
      /**
       * Format Date and Temporal parameters as Firebird literals. A DATE or TIME parameter
       * rejects a full timestamp string, so the statement is described (once
       * per SQL text, cached) to learn each parameter's type.
       */
      async _formatDates(sql, rows) {
        const types = await this._describeParams(sql);
        for (const values of rows) {
          for (let i = 0; i < values.length; i++) {
            if (values[i] instanceof Date)
              values[i] = formatDateParam(values[i], types[i]);
            else {
              const kind = (0, temporal_1.temporalKind)(values[i]);
              if (kind)
                values[i] = (0, temporal_1.temporalText)(values[i], kind, temporalTarget(types[i]));
            }
          }
        }
      }
      /** Resolve named placeholders and convert values firebird-wasm cannot bind as-is. */
      async _prepareParams(query, params, options) {
        const bound = this._bindParams(query, params, options);
        if (bound.dates)
          await this._formatDates(bound.sql, [bound.values]);
        return bound;
      }
      async _describeParams(sql) {
        const cache = this._entry.paramTypes;
        let types = cache.get(sql);
        if (!types) {
          try {
            const desc = await this._fb().describeQuery(sql);
            types = (desc.params || []).map((p) => p.type);
          } catch {
            types = [];
          }
          if (cache.size >= 256)
            cache.delete(cache.keys().next().value);
          cache.set(sql, types);
        }
        return types;
      }
      transaction(options, callback) {
        return this.startTransaction(options, callback);
      }
      startTransaction(options, callback) {
        if (typeof options === "function") {
          callback = options;
          options = void 0;
        }
        const wireOnly = (0, utils_1.wireOnlyTransactionOptions)(options);
        if (wireOnly.length) {
          const err = new Error(wireOnly.join(", ") + " not supported by the WASM backend; use the wire backend");
          process.nextTick(() => {
            if (callback)
              callback(err);
          });
          return this;
        }
        const wasmTxOpts = mapTransactionOptions(options);
        const diagStart = (0, diagnostics_1.hasTransactionSubscribers)() ? (0, diagnostics_1.nowMs)() : 0;
        (async () => {
          const fb = this._fb();
          const release = wasmTxOpts.readOnly ? void 0 : await acquireWriteLock(this._entry, this._lockTimeout(options));
          try {
            return { open: await openWasmTransaction(fb, wasmTxOpts), release };
          } catch (err) {
            if (release)
              release();
            throw err;
          }
        })().then(({ open: open2, release }) => {
          const tx = new WasmTransaction(this, open2, wasmTxOpts, release);
          (0, diagnostics_1.publishTransaction)("start", diagStart, this.options, tx, options);
          this.emit("transaction", options);
          if (callback)
            callback(void 0, tx);
        }, (err) => {
          const e = normalizeWasmError(err);
          (0, diagnostics_1.publishTransaction)("start", diagStart, this.options, void 0, options, e);
          if (callback)
            callback(e);
        });
        return this;
      }
      async _autocommit(query, params, asObject, options) {
        const diagStart = (0, diagnostics_1.hasQuerySubscribers)() ? (0, diagnostics_1.publishQueryStart)(query, params, this.options, this, false) : 0;
        try {
          const fb = this._fb();
          const release = mayWrite(query) ? await acquireWriteLock(this._entry, this._lockTimeout()) : void 0;
          let res;
          try {
            res = await runStatement(fb, this, query, params, asObject, options);
          } finally {
            if (release)
              release();
          }
          if (res.wrote)
            await this._afterCommit();
          (0, diagnostics_1.publishQueryEnd)(diagStart, query, params, this.options, this, res.rows, res.isSelect, false);
          return res.value;
        } catch (err) {
          const e = (0, callback_1.toError)(err);
          (0, diagnostics_1.publishQueryError)(diagStart, query, params, this.options, this, e, false);
          throw e;
        }
      }
      query(query, params, callback, options) {
        if (typeof params === "function") {
          options = callback;
          callback = params;
          params = void 0;
        }
        this._autocommit(query, params, true, options).then((res) => callback && callback(void 0, res), (err) => callback && callback((0, callback_1.toError)(err)));
        return this;
      }
      execute(query, params, callback, options) {
        if (typeof params === "function") {
          options = callback;
          callback = params;
          params = void 0;
        }
        this._autocommit(query, params, false, options).then((res) => callback && callback(void 0, res), (err) => callback && callback((0, callback_1.toError)(err)));
        return this;
      }
      executeBatch(query, rows, callback, options) {
        this.withTransaction((tx) => tx.executeBatchAsync(query, rows, options)).then((res) => callback && callback(void 0, res), (err) => callback && callback((0, callback_1.toError)(err)));
        return this;
      }
      sequentially(query, params, on, callback, options = {}) {
        if (typeof params === "function") {
          options = callback;
          callback = on;
          on = params;
          params = void 0;
        }
        this.withTransaction((tx) => new Promise((resolve, reject) => tx.sequentially(query, params, on, (err) => err ? reject(err) : resolve(), options))).then(() => callback && callback(), (err) => callback && callback((0, callback_1.toError)(err)));
        return this;
      }
      ping(timeout, callback) {
        if (typeof timeout === "function") {
          callback = timeout;
        }
        (async () => {
          await this._fb().query("SELECT 1 FROM RDB$DATABASE");
        })().then(() => callback && callback(), (err) => callback && callback((0, callback_1.toError)(err)));
        return this;
      }
      cancel(kind, callback) {
        if (typeof kind === "function") {
          callback = kind;
        }
        (async () => {
          await this._fb().cancelOperation();
        })().then(() => callback && callback(), (err) => callback && callback((0, callback_1.toError)(err)));
        return this;
      }
      /**
       * Write the in-memory database image to its `.fdb` file now. A no-op for
       * `memory://` databases. Needed only with `wasmPersist: 'manual'` or to
       * checkpoint a `'detach'` database.
       */
      persist(callback) {
        (async () => {
          this._fb();
          await persistEngine(this._entry);
        })().then(() => callback && callback(), (err) => callback && callback((0, callback_1.toError)(err)));
        return this;
      }
      detach(callback, _force) {
        if (this.connection._pooled) {
          this.emit("detach", false);
          if (callback)
            callback();
          return this;
        }
        if (this.connection._isClosed) {
          if (callback)
            callback();
          return this;
        }
        this.connection._isDetach = true;
        this.connection._isClosed = true;
        releaseEngine(this._entry, false).then(() => {
          this.emit("detach", false);
          if (callback)
            callback();
        }, (err) => {
          this.emit("detach", false);
          if (callback)
            callback((0, callback_1.toError)(err));
        });
        return this;
      }
      drop(callback) {
        this.connection._isDetach = true;
        this.connection._isClosed = true;
        releaseEngine(this._entry, true).then(() => callback && callback(), (err) => callback && callback((0, callback_1.toError)(err)));
        return this;
      }
      queryAsync(query, params, options) {
        return (0, callback_1.fromCallback)((cb) => this.query(query, params, cb, options));
      }
      executeAsync(query, params, options) {
        return (0, callback_1.fromCallback)((cb) => this.execute(query, params, cb, options));
      }
      executeBatchAsync(query, rows, options) {
        return (0, callback_1.fromCallback)((cb) => this.executeBatch(query, rows, cb, options));
      }
      sequentiallyAsync(query, params, on, options) {
        if (typeof params === "function") {
          options = on;
          on = params;
          params = void 0;
        }
        return (0, callback_1.fromCallback)((cb) => this.sequentially(query, params, on, cb, options));
      }
      transactionAsync(options) {
        return (0, callback_1.fromCallback)((cb) => this.startTransaction(options, cb));
      }
      startTransactionAsync(options) {
        return this.transactionAsync(options);
      }
      pingAsync(timeout) {
        return (0, callback_1.fromCallback)((cb) => this.ping(timeout, cb));
      }
      /**
       * Reset the session with ALTER SESSION RESET (Firebird 4+). The callback's
       * second argument is false when the server has no session reset.
       */
      resetSession(callback) {
        (0, utils_1.resetSessionByQuery)(this, callback);
        return this;
      }
      resetSessionAsync() {
        return (0, callback_1.fromCallback)((cb) => this.resetSession(cb));
      }
      cancelAsync(kind) {
        return (0, callback_1.fromCallback)((cb) => this.cancel(kind, cb));
      }
      persistAsync() {
        return (0, callback_1.fromCallback)((cb) => this.persist(cb));
      }
      detachAsync(force) {
        return (0, callback_1.fromCallback)((cb) => this.detach(cb, force));
      }
      dropAsync() {
        return (0, callback_1.fromCallback)((cb) => this.drop(cb));
      }
      async withTransaction(work, options) {
        const transaction = await this.transactionAsync(options);
        try {
          const result = await work(transaction);
          await transaction.commitAsync();
          return result;
        } catch (err) {
          try {
            await transaction.rollbackAsync();
          } catch {
          }
          throw err;
        }
      }
    };
    exports2.WasmDatabase = WasmDatabase;
    function wasmOptions(options) {
      if (typeof options === "string" && options.startsWith(exports2.WASM_MEMORY_PREFIX)) {
        return { database: options, wasm: true };
      }
      return (0, uri_1.normalizeOptions)(options);
    }
    function open(options, mode, callback) {
      if ((0, credentials_1.hasCredentialFunctions)(options)) {
        (0, credentials_1.resolveCredentials)(options, (err, resolved) => err ? callback(err, void 0) : open(resolved, mode, callback));
        return;
      }
      let opts;
      try {
        opts = wasmOptions(options);
      } catch (err) {
        callback((0, callback_1.toError)(err), void 0);
        return;
      }
      openEngine(opts, mode).then((entry) => {
        const db = new WasmDatabase(entry, opts);
        callback(null, db);
        db.emit("attach", db);
      }, (err) => callback(normalizeWasmError(err), void 0));
    }
    function attachWasm(options, callback) {
      open(options, "attach", callback);
    }
    function createWasm(options, callback) {
      open(options, "create", callback);
    }
    function attachOrCreateWasm(options, callback) {
      open(options, "attachOrCreate", callback);
    }
    function dropWasm(options, callback) {
      attachWasm(options, (err, db) => {
        if (err || !db) {
          callback(err);
          return;
        }
        db.drop(callback);
      });
    }
    function poolWasm(max, options) {
      const normalized = Object.assign({}, wasmOptions(options), { isPool: true, wasm: true });
      return new pool_1.default(attachWasm, max, normalized);
    }
    exports2.wasm = {
      isAvailable: hasWasmDriver,
      loadDriver: loadWasmDriver,
      attach: attachWasm,
      create: createWasm,
      attachOrCreate: attachOrCreateWasm,
      drop: dropWasm,
      pool: poolWasm,
      attachAsync: (options) => (0, callback_1.fromCallback)((cb) => attachWasm(options, cb)),
      createAsync: (options) => (0, callback_1.fromCallback)((cb) => createWasm(options, cb)),
      attachOrCreateAsync: (options) => (0, callback_1.fromCallback)((cb) => attachOrCreateWasm(options, cb)),
      dropAsync: (options) => (0, callback_1.fromCallback)((cb) => dropWasm(options, cb))
    };
  }
});

// node_modules/node-firebird/lib/types.js
var require_types = __commonJS({
  "node_modules/node-firebird/lib/types.js"(exports2) {
    "use strict";
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.ShutdownKind = exports2.ShutdownMode = void 0;
    var ShutdownMode;
    (function(ShutdownMode2) {
      ShutdownMode2[ShutdownMode2["NORMAL"] = 0] = "NORMAL";
      ShutdownMode2[ShutdownMode2["MULTI"] = 1] = "MULTI";
      ShutdownMode2[ShutdownMode2["SINGLE"] = 2] = "SINGLE";
      ShutdownMode2[ShutdownMode2["FULL"] = 3] = "FULL";
    })(ShutdownMode || (exports2.ShutdownMode = ShutdownMode = {}));
    var ShutdownKind;
    (function(ShutdownKind2) {
      ShutdownKind2[ShutdownKind2["FORCED"] = 0] = "FORCED";
      ShutdownKind2[ShutdownKind2["DENY_TRANSACTION"] = 1] = "DENY_TRANSACTION";
      ShutdownKind2[ShutdownKind2["DENY_ATTACHMENT"] = 2] = "DENY_ATTACHMENT";
    })(ShutdownKind || (exports2.ShutdownKind = ShutdownKind = {}));
  }
});

// node_modules/node-firebird/lib/index.js
var require_lib = __commonJS({
  "node_modules/node-firebird/lib/index.js"(exports2) {
    "use strict";
    var __createBinding = exports2 && exports2.__createBinding || (Object.create ? (function(o, m, k, k2) {
      if (k2 === void 0) k2 = k;
      var desc = Object.getOwnPropertyDescriptor(m, k);
      if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
        desc = { enumerable: true, get: function() {
          return m[k];
        } };
      }
      Object.defineProperty(o, k2, desc);
    }) : (function(o, m, k, k2) {
      if (k2 === void 0) k2 = k;
      o[k2] = m[k];
    }));
    var __exportStar = exports2 && exports2.__exportStar || function(m, exports3) {
      for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports3, p)) __createBinding(exports3, m, p);
    };
    var __importDefault = exports2 && exports2.__importDefault || function(mod) {
      return mod && mod.__esModule ? mod : { "default": mod };
    };
    Object.defineProperty(exports2, "__esModule", { value: true });
    exports2.isc_dpb_user_name = exports2.isc_dpb_no_reserve = exports2.isc_dpb_quit_log = exports2.isc_dpb_begin_log = exports2.isc_dpb_force_write = exports2.isc_dpb_delete_shadow = exports2.isc_dpb_sweep_interval = exports2.isc_dpb_activate_shadow = exports2.isc_dpb_encrypt_key = exports2.isc_dpb_sys_user_name = exports2.isc_dpb_license = exports2.isc_dpb_damaged = exports2.isc_dpb_no_garbage_collect = exports2.isc_dpb_trace = exports2.isc_dpb_number_of_users = exports2.isc_dpb_dbkey_scope = exports2.isc_dpb_disable_journal = exports2.isc_dpb_enable_journal = exports2.isc_dpb_sweep = exports2.isc_dpb_verify = exports2.isc_dpb_garbage_collect = exports2.isc_dpb_debug = exports2.isc_dpb_buffer_length = exports2.isc_dpb_num_buffers = exports2.isc_dpb_page_size = exports2.isc_dpb_journal = exports2.isc_dpb_allocation = exports2.isc_dpb_cdd_pathname = exports2.isc_dpb_version2 = exports2.isc_dpb_version1 = exports2.ISOLATION_READ_COMMITTED_READ_CONSISTENCY = exports2.ISOLATION_READ_COMMITTED_READ_ONLY = exports2.ISOLATION_SERIALIZABLE = exports2.ISOLATION_REPEATABLE_READ = exports2.ISOLATION_READ_COMMITTED = exports2.ISOLATION_READ_UNCOMMITTED = exports2.NUMERIC_MODE_STRING = exports2.NUMERIC_MODE_SAFE = exports2.NUMERIC_MODE_LOSSY = exports2.WIRE_CRYPT_REQUIRED = exports2.WIRE_CRYPT_ENABLE = exports2.WIRE_CRYPT_DISABLE = exports2.AUTH_PLUGIN_SRP512 = exports2.AUTH_PLUGIN_SRP384 = exports2.AUTH_PLUGIN_SRP256 = exports2.AUTH_PLUGIN_SRP = exports2.AUTH_PLUGIN_LEGACY = exports2.diagnosticsChannels = exports2.DIAGNOSTICS_CHANNELS = exports2.GDSCode = void 0;
    exports2.isc_dpb_auth_plugin_list = exports2.isc_dpb_specific_auth_data = exports2.isc_dpb_os_user = exports2.isc_dpb_host_name = exports2.isc_dpb_remote_protocol = exports2.isc_dpb_client_version = exports2.isc_dpb_auth_block = exports2.isc_dpb_ext_call_depth = exports2.isc_dpb_utf8_filename = exports2.isc_dpb_org_filename = exports2.isc_dpb_trusted_role = exports2.isc_dpb_process_name = exports2.isc_dpb_trusted_auth = exports2.isc_dpb_no_db_triggers = exports2.isc_dpb_process_id = exports2.isc_dpb_address_path = exports2.isc_dpb_gsec_attach = exports2.isc_dpb_set_db_charset = exports2.isc_dpb_gstat_attach = exports2.isc_dpb_gfix_attach = exports2.isc_dpb_set_db_sql_dialect = exports2.isc_dpb_set_db_readonly = exports2.isc_dpb_sql_dialect = exports2.isc_dpb_working_directory = exports2.isc_dpb_set_page_buffers = exports2.isc_dpb_sql_role_name = exports2.isc_dpb_gbak_attach = exports2.isc_dpb_dummy_packet_interval = exports2.isc_dpb_connect_timeout = exports2.isc_dpb_sec_attach = exports2.isc_dpb_overwrite = exports2.isc_dpb_reserved = exports2.isc_dpb_shutdown_delay = exports2.isc_dpb_online = exports2.isc_dpb_shutdown = exports2.isc_dpb_cache_manager = exports2.isc_dpb_lc_ctype = exports2.isc_dpb_lc_messages = exports2.isc_dpb_old_dump_id = exports2.isc_dpb_old_start_file = exports2.isc_dpb_old_start_seqno = exports2.isc_dpb_old_start_page = exports2.isc_dpb_old_file = exports2.isc_dpb_old_num_files = exports2.isc_dpb_old_file_size = exports2.isc_dpb_online_dump = exports2.isc_dpb_interp = exports2.isc_dpb_sys_user_name_enc = exports2.isc_dpb_password_enc = exports2.isc_dpb_password = void 0;
    exports2.loadWasmDriver = exports2.hasWasmDriver = exports2.wasm = exports2.loadNativeDriver = exports2.hasNativeDriver = exports2.native = exports2.parseNamedPlaceholders = exports2.parseConnectionString = exports2.parseConnectionUri = exports2.connection = exports2.SQL_TYPES = exports2.escape = exports2.isc_dpb_search_path = exports2.isc_dpb_max_inline_blob_size = exports2.isc_dpb_max_blob_cache_size = exports2.isc_dpb_owner = exports2.isc_dpb_worker_attach = exports2.isc_dpb_parallel_workers = exports2.isc_dpb_upgrade_db = exports2.isc_dpb_clear_map = exports2.isc_dpb_decfloat_traps = exports2.isc_dpb_decfloat_round = exports2.isc_dpb_set_bind = exports2.isc_dpb_set_db_replica = exports2.isc_dpb_session_time_zone = exports2.isc_dpb_map_attach = exports2.isc_dpb_reset_icu = exports2.isc_dpb_nolinger = exports2.isc_dpb_config = exports2.isc_dpb_auth_plugin_name = void 0;
    exports2.attach = attach;
    exports2.drop = drop;
    exports2.create = create;
    exports2.attachOrCreate = attachOrCreate;
    exports2.pool = pool;
    exports2.poolCluster = poolCluster;
    exports2.attachAsync = attachAsync;
    exports2.createAsync = createAsync;
    exports2.attachOrCreateAsync = attachOrCreateAsync;
    exports2.dropAsync = dropAsync;
    var const_1 = __importDefault(require_const());
    var callback_1 = require_callback();
    var connection_1 = __importDefault(require_connection());
    var pool_1 = __importDefault(require_pool());
    var pool_cluster_1 = __importDefault(require_pool_cluster());
    var utils_1 = require_utils();
    var uri_1 = require_uri();
    Object.defineProperty(exports2, "parseConnectionUri", { enumerable: true, get: function() {
      return uri_1.parseConnectionUri;
    } });
    Object.defineProperty(exports2, "parseConnectionString", { enumerable: true, get: function() {
      return uri_1.parseConnectionString;
    } });
    var credentials_1 = require_credentials();
    var native_1 = require_native();
    Object.defineProperty(exports2, "native", { enumerable: true, get: function() {
      return native_1.native;
    } });
    Object.defineProperty(exports2, "hasNativeDriver", { enumerable: true, get: function() {
      return native_1.hasNativeDriver;
    } });
    Object.defineProperty(exports2, "loadNativeDriver", { enumerable: true, get: function() {
      return native_1.loadNativeDriver;
    } });
    var wasm_1 = require_wasm();
    Object.defineProperty(exports2, "wasm", { enumerable: true, get: function() {
      return wasm_1.wasm;
    } });
    Object.defineProperty(exports2, "hasWasmDriver", { enumerable: true, get: function() {
      return wasm_1.hasWasmDriver;
    } });
    Object.defineProperty(exports2, "loadWasmDriver", { enumerable: true, get: function() {
      return wasm_1.loadWasmDriver;
    } });
    __exportStar(require_types(), exports2);
    var gdscodes_1 = require_gdscodes();
    Object.defineProperty(exports2, "GDSCode", { enumerable: true, get: function() {
      return gdscodes_1.GDSCode;
    } });
    var diagnostics_1 = require_diagnostics();
    Object.defineProperty(exports2, "DIAGNOSTICS_CHANNELS", { enumerable: true, get: function() {
      return diagnostics_1.DIAGNOSTICS_CHANNELS;
    } });
    Object.defineProperty(exports2, "diagnosticsChannels", { enumerable: true, get: function() {
      return diagnostics_1.channels;
    } });
    if (typeof setImmediate === "undefined") {
      global.setImmediate = function(cb) {
        process.nextTick(cb);
      };
    }
    exports2.AUTH_PLUGIN_LEGACY = const_1.default.AUTH_PLUGIN_LEGACY;
    exports2.AUTH_PLUGIN_SRP = const_1.default.AUTH_PLUGIN_SRP;
    exports2.AUTH_PLUGIN_SRP256 = const_1.default.AUTH_PLUGIN_SRP256;
    exports2.AUTH_PLUGIN_SRP384 = const_1.default.AUTH_PLUGIN_SRP384;
    exports2.AUTH_PLUGIN_SRP512 = const_1.default.AUTH_PLUGIN_SRP512;
    exports2.WIRE_CRYPT_DISABLE = const_1.default.WIRE_CRYPT_DISABLE;
    exports2.WIRE_CRYPT_ENABLE = const_1.default.WIRE_CRYPT_ENABLE;
    exports2.WIRE_CRYPT_REQUIRED = const_1.default.WIRE_CRYPT_REQUIRED;
    exports2.NUMERIC_MODE_LOSSY = const_1.default.NUMERIC_MODE_LOSSY;
    exports2.NUMERIC_MODE_SAFE = const_1.default.NUMERIC_MODE_SAFE;
    exports2.NUMERIC_MODE_STRING = const_1.default.NUMERIC_MODE_STRING;
    exports2.ISOLATION_READ_UNCOMMITTED = const_1.default.ISOLATION_READ_UNCOMMITTED;
    exports2.ISOLATION_READ_COMMITTED = const_1.default.ISOLATION_READ_COMMITTED;
    exports2.ISOLATION_REPEATABLE_READ = const_1.default.ISOLATION_REPEATABLE_READ;
    exports2.ISOLATION_SERIALIZABLE = const_1.default.ISOLATION_SERIALIZABLE;
    exports2.ISOLATION_READ_COMMITTED_READ_ONLY = const_1.default.ISOLATION_READ_COMMITTED_READ_ONLY;
    exports2.ISOLATION_READ_COMMITTED_READ_CONSISTENCY = const_1.default.ISOLATION_READ_COMMITTED_READ_CONSISTENCY;
    exports2.isc_dpb_version1 = const_1.default.isc_dpb_version1;
    exports2.isc_dpb_version2 = const_1.default.isc_dpb_version2;
    exports2.isc_dpb_cdd_pathname = const_1.default.isc_dpb_cdd_pathname;
    exports2.isc_dpb_allocation = const_1.default.isc_dpb_allocation;
    exports2.isc_dpb_journal = const_1.default.isc_dpb_journal;
    exports2.isc_dpb_page_size = const_1.default.isc_dpb_page_size;
    exports2.isc_dpb_num_buffers = const_1.default.isc_dpb_num_buffers;
    exports2.isc_dpb_buffer_length = const_1.default.isc_dpb_buffer_length;
    exports2.isc_dpb_debug = const_1.default.isc_dpb_debug;
    exports2.isc_dpb_garbage_collect = const_1.default.isc_dpb_garbage_collect;
    exports2.isc_dpb_verify = const_1.default.isc_dpb_verify;
    exports2.isc_dpb_sweep = const_1.default.isc_dpb_sweep;
    exports2.isc_dpb_enable_journal = const_1.default.isc_dpb_enable_journal;
    exports2.isc_dpb_disable_journal = const_1.default.isc_dpb_disable_journal;
    exports2.isc_dpb_dbkey_scope = const_1.default.isc_dpb_dbkey_scope;
    exports2.isc_dpb_number_of_users = const_1.default.isc_dpb_number_of_users;
    exports2.isc_dpb_trace = const_1.default.isc_dpb_trace;
    exports2.isc_dpb_no_garbage_collect = const_1.default.isc_dpb_no_garbage_collect;
    exports2.isc_dpb_damaged = const_1.default.isc_dpb_damaged;
    exports2.isc_dpb_license = const_1.default.isc_dpb_license;
    exports2.isc_dpb_sys_user_name = const_1.default.isc_dpb_sys_user_name;
    exports2.isc_dpb_encrypt_key = const_1.default.isc_dpb_encrypt_key;
    exports2.isc_dpb_activate_shadow = const_1.default.isc_dpb_activate_shadow;
    exports2.isc_dpb_sweep_interval = const_1.default.isc_dpb_sweep_interval;
    exports2.isc_dpb_delete_shadow = const_1.default.isc_dpb_delete_shadow;
    exports2.isc_dpb_force_write = const_1.default.isc_dpb_force_write;
    exports2.isc_dpb_begin_log = const_1.default.isc_dpb_begin_log;
    exports2.isc_dpb_quit_log = const_1.default.isc_dpb_quit_log;
    exports2.isc_dpb_no_reserve = const_1.default.isc_dpb_no_reserve;
    exports2.isc_dpb_user_name = const_1.default.isc_dpb_user_name;
    exports2.isc_dpb_password = const_1.default.isc_dpb_password;
    exports2.isc_dpb_password_enc = const_1.default.isc_dpb_password_enc;
    exports2.isc_dpb_sys_user_name_enc = const_1.default.isc_dpb_sys_user_name_enc;
    exports2.isc_dpb_interp = const_1.default.isc_dpb_interp;
    exports2.isc_dpb_online_dump = const_1.default.isc_dpb_online_dump;
    exports2.isc_dpb_old_file_size = const_1.default.isc_dpb_old_file_size;
    exports2.isc_dpb_old_num_files = const_1.default.isc_dpb_old_num_files;
    exports2.isc_dpb_old_file = const_1.default.isc_dpb_old_file;
    exports2.isc_dpb_old_start_page = const_1.default.isc_dpb_old_start_page;
    exports2.isc_dpb_old_start_seqno = const_1.default.isc_dpb_old_start_seqno;
    exports2.isc_dpb_old_start_file = const_1.default.isc_dpb_old_start_file;
    exports2.isc_dpb_old_dump_id = const_1.default.isc_dpb_old_dump_id;
    exports2.isc_dpb_lc_messages = const_1.default.isc_dpb_lc_messages;
    exports2.isc_dpb_lc_ctype = const_1.default.isc_dpb_lc_ctype;
    exports2.isc_dpb_cache_manager = const_1.default.isc_dpb_cache_manager;
    exports2.isc_dpb_shutdown = const_1.default.isc_dpb_shutdown;
    exports2.isc_dpb_online = const_1.default.isc_dpb_online;
    exports2.isc_dpb_shutdown_delay = const_1.default.isc_dpb_shutdown_delay;
    exports2.isc_dpb_reserved = const_1.default.isc_dpb_reserved;
    exports2.isc_dpb_overwrite = const_1.default.isc_dpb_overwrite;
    exports2.isc_dpb_sec_attach = const_1.default.isc_dpb_sec_attach;
    exports2.isc_dpb_connect_timeout = const_1.default.isc_dpb_connect_timeout;
    exports2.isc_dpb_dummy_packet_interval = const_1.default.isc_dpb_dummy_packet_interval;
    exports2.isc_dpb_gbak_attach = const_1.default.isc_dpb_gbak_attach;
    exports2.isc_dpb_sql_role_name = const_1.default.isc_dpb_sql_role_name;
    exports2.isc_dpb_set_page_buffers = const_1.default.isc_dpb_set_page_buffers;
    exports2.isc_dpb_working_directory = const_1.default.isc_dpb_working_directory;
    exports2.isc_dpb_sql_dialect = const_1.default.isc_dpb_sql_dialect;
    exports2.isc_dpb_set_db_readonly = const_1.default.isc_dpb_set_db_readonly;
    exports2.isc_dpb_set_db_sql_dialect = const_1.default.isc_dpb_set_db_sql_dialect;
    exports2.isc_dpb_gfix_attach = const_1.default.isc_dpb_gfix_attach;
    exports2.isc_dpb_gstat_attach = const_1.default.isc_dpb_gstat_attach;
    exports2.isc_dpb_set_db_charset = const_1.default.isc_dpb_set_db_charset;
    exports2.isc_dpb_gsec_attach = const_1.default.isc_dpb_gsec_attach;
    exports2.isc_dpb_address_path = const_1.default.isc_dpb_address_path;
    exports2.isc_dpb_process_id = const_1.default.isc_dpb_process_id;
    exports2.isc_dpb_no_db_triggers = const_1.default.isc_dpb_no_db_triggers;
    exports2.isc_dpb_trusted_auth = const_1.default.isc_dpb_trusted_auth;
    exports2.isc_dpb_process_name = const_1.default.isc_dpb_process_name;
    exports2.isc_dpb_trusted_role = const_1.default.isc_dpb_trusted_role;
    exports2.isc_dpb_org_filename = const_1.default.isc_dpb_org_filename;
    exports2.isc_dpb_utf8_filename = const_1.default.isc_dpb_utf8_filename;
    exports2.isc_dpb_ext_call_depth = const_1.default.isc_dpb_ext_call_depth;
    exports2.isc_dpb_auth_block = const_1.default.isc_dpb_auth_block;
    exports2.isc_dpb_client_version = const_1.default.isc_dpb_client_version;
    exports2.isc_dpb_remote_protocol = const_1.default.isc_dpb_remote_protocol;
    exports2.isc_dpb_host_name = const_1.default.isc_dpb_host_name;
    exports2.isc_dpb_os_user = const_1.default.isc_dpb_os_user;
    exports2.isc_dpb_specific_auth_data = const_1.default.isc_dpb_specific_auth_data;
    exports2.isc_dpb_auth_plugin_list = const_1.default.isc_dpb_auth_plugin_list;
    exports2.isc_dpb_auth_plugin_name = const_1.default.isc_dpb_auth_plugin_name;
    exports2.isc_dpb_config = const_1.default.isc_dpb_config;
    exports2.isc_dpb_nolinger = const_1.default.isc_dpb_nolinger;
    exports2.isc_dpb_reset_icu = const_1.default.isc_dpb_reset_icu;
    exports2.isc_dpb_map_attach = const_1.default.isc_dpb_map_attach;
    exports2.isc_dpb_session_time_zone = const_1.default.isc_dpb_session_time_zone;
    exports2.isc_dpb_set_db_replica = const_1.default.isc_dpb_set_db_replica;
    exports2.isc_dpb_set_bind = const_1.default.isc_dpb_set_bind;
    exports2.isc_dpb_decfloat_round = const_1.default.isc_dpb_decfloat_round;
    exports2.isc_dpb_decfloat_traps = const_1.default.isc_dpb_decfloat_traps;
    exports2.isc_dpb_clear_map = const_1.default.isc_dpb_clear_map;
    exports2.isc_dpb_upgrade_db = const_1.default.isc_dpb_upgrade_db;
    exports2.isc_dpb_parallel_workers = const_1.default.isc_dpb_parallel_workers;
    exports2.isc_dpb_worker_attach = const_1.default.isc_dpb_worker_attach;
    exports2.isc_dpb_owner = const_1.default.isc_dpb_owner;
    exports2.isc_dpb_max_blob_cache_size = const_1.default.isc_dpb_max_blob_cache_size;
    exports2.isc_dpb_max_inline_blob_size = const_1.default.isc_dpb_max_inline_blob_size;
    exports2.isc_dpb_search_path = const_1.default.isc_dpb_search_path;
    exports2.escape = utils_1.escape;
    exports2.SQL_TYPES = Object.freeze({
      SQL_TEXT: const_1.default.SQL_TEXT,
      SQL_VARYING: const_1.default.SQL_VARYING,
      SQL_SHORT: const_1.default.SQL_SHORT,
      SQL_LONG: const_1.default.SQL_LONG,
      SQL_FLOAT: const_1.default.SQL_FLOAT,
      SQL_DOUBLE: const_1.default.SQL_DOUBLE,
      SQL_D_FLOAT: const_1.default.SQL_D_FLOAT,
      SQL_TIMESTAMP: const_1.default.SQL_TIMESTAMP,
      SQL_BLOB: const_1.default.SQL_BLOB,
      SQL_ARRAY: const_1.default.SQL_ARRAY,
      SQL_QUAD: const_1.default.SQL_QUAD,
      SQL_TYPE_TIME: const_1.default.SQL_TYPE_TIME,
      SQL_TYPE_DATE: const_1.default.SQL_TYPE_DATE,
      SQL_INT64: const_1.default.SQL_INT64,
      SQL_INT128: const_1.default.SQL_INT128,
      SQL_TIMESTAMP_TZ: const_1.default.SQL_TIMESTAMP_TZ,
      SQL_TIMESTAMP_TZ_EX: const_1.default.SQL_TIMESTAMP_TZ_EX,
      SQL_TIME_TZ: const_1.default.SQL_TIME_TZ,
      SQL_TIME_TZ_EX: const_1.default.SQL_TIME_TZ_EX,
      SQL_DEC16: const_1.default.SQL_DEC16,
      SQL_DEC34: const_1.default.SQL_DEC34,
      SQL_BOOLEAN: const_1.default.SQL_BOOLEAN,
      SQL_NULL: const_1.default.SQL_NULL
    });
    function closeOnError(cnx, callback) {
      var settled = false;
      return function(err, ret) {
        if (settled) {
          return;
        }
        settled = true;
        if (err) {
          cnx._isDetach = true;
          cnx._isClosed = true;
          cnx._queue = [];
          cnx._pending = [];
          cnx._clearWatchdog();
          if (cnx._socket) {
            cnx._socket.destroy();
          }
        }
        if (callback) {
          callback(err, ret);
        }
      };
    }
    function attach(options, callback) {
      options = (0, uri_1.normalizeOptions)(options);
      if ((0, credentials_1.hasCredentialFunctions)(options)) {
        (0, credentials_1.resolveCredentials)(options, function(err, resolved) {
          if (err) {
            callback(err);
            return;
          }
          attach(resolved, callback);
        });
        return;
      }
      if (options.wasm && !options.manager) {
        (0, wasm_1.attachWasm)(options, callback);
        return;
      }
      if (options.native && !options.manager) {
        (0, native_1.attachNative)(options, callback);
        return;
      }
      var host = options.host || const_1.default.DEFAULT_HOST;
      var port = options.port || const_1.default.DEFAULT_PORT;
      var manager = options.manager || false;
      var cnx = exports2.connection = new connection_1.default(host, port, function(err) {
        if (err) {
          (0, callback_1.doError)(err, callback);
          return;
        }
        var done = closeOnError(cnx, callback);
        cnx.connect(options, function(err2) {
          if (err2) {
            (0, callback_1.doError)(err2, done);
          } else {
            if (manager)
              cnx.svcattach(options, done);
            else
              cnx.attach(options, done);
          }
        });
      }, options);
    }
    function drop(options, callback) {
      options = (0, uri_1.normalizeOptions)(options);
      if ((0, credentials_1.hasCredentialFunctions)(options)) {
        (0, credentials_1.resolveCredentials)(options, function(err, resolved) {
          if (err) {
            callback(err);
            return;
          }
          drop(resolved, callback);
        });
        return;
      }
      if (options.wasm) {
        (0, wasm_1.dropWasm)(options, callback);
        return;
      }
      if (options.native) {
        (0, native_1.dropNative)(options, callback);
        return;
      }
      attach(options, function(err, db) {
        if (err) {
          callback({ error: err, message: "Drop error" });
          return;
        }
        db.drop(callback);
      });
    }
    function create(options, callback) {
      options = (0, uri_1.normalizeOptions)(options);
      if ((0, credentials_1.hasCredentialFunctions)(options)) {
        (0, credentials_1.resolveCredentials)(options, function(err, resolved) {
          if (err) {
            callback(err);
            return;
          }
          create(resolved, callback);
        });
        return;
      }
      if (options.wasm) {
        (0, wasm_1.createWasm)(options, callback);
        return;
      }
      if (options.native) {
        (0, native_1.createNative)(options, callback);
        return;
      }
      var host = options.host || const_1.default.DEFAULT_HOST;
      var port = options.port || const_1.default.DEFAULT_PORT;
      var cnx = exports2.connection = new connection_1.default(host, port, function(err) {
        var self = cnx;
        if (err) {
          callback({ error: err, message: "Connect error" }, void 0);
          return;
        }
        var done = closeOnError(cnx, callback);
        cnx.connect(options, function(err2) {
          if (err2) {
            if (self.db)
              self.db.emit("error", err2);
            (0, callback_1.doError)(err2, done);
            return;
          }
          cnx.createDatabase(options, done);
        });
      }, options);
    }
    function attachOrCreate(options, callback) {
      options = (0, uri_1.normalizeOptions)(options);
      if ((0, credentials_1.hasCredentialFunctions)(options)) {
        (0, credentials_1.resolveCredentials)(options, function(err, resolved) {
          if (err) {
            callback(err);
            return;
          }
          attachOrCreate(resolved, callback);
        });
        return;
      }
      if (options.wasm) {
        (0, wasm_1.attachOrCreateWasm)(options, callback);
        return;
      }
      if (options.native) {
        (0, native_1.attachOrCreateNative)(options, callback);
        return;
      }
      var host = options.host || const_1.default.DEFAULT_HOST;
      var port = options.port || const_1.default.DEFAULT_PORT;
      var cnx = exports2.connection = new connection_1.default(host, port, function(err) {
        var self = cnx;
        if (err) {
          callback({ error: err, message: "Connect error" }, void 0);
          return;
        }
        var done = closeOnError(cnx, callback);
        cnx.connect(options, function(err2) {
          if (err2) {
            (0, callback_1.doError)(err2, done);
            return;
          }
          cnx.attach(options, function(err3, ret) {
            if (!err3) {
              if (self.db)
                self.db.emit("connect", ret);
              (0, callback_1.doCallback)(ret, done);
              return;
            }
            if (cnx._isClosed) {
              done(err3);
              return;
            }
            cnx.createDatabase(options, done);
          });
        });
      }, options);
    }
    function pool(max, options) {
      return new pool_1.default(attach, max, Object.assign({}, (0, uri_1.normalizeOptions)(options), { isPool: true }));
    }
    function poolCluster(options) {
      const normalized = { ...options || {} };
      normalized.defaults = (0, uri_1.normalizeOptions)(normalized.defaults || {});
      return new pool_cluster_1.default(attach, normalized);
    }
    var named_params_1 = require_named_params();
    Object.defineProperty(exports2, "parseNamedPlaceholders", { enumerable: true, get: function() {
      return named_params_1.parseNamedPlaceholders;
    } });
    function attachAsync(options) {
      return (0, callback_1.fromCallback)(function(cb) {
        attach(options, cb);
      });
    }
    function createAsync(options) {
      return (0, callback_1.fromCallback)(function(cb) {
        create(options, cb);
      });
    }
    function attachOrCreateAsync(options) {
      return (0, callback_1.fromCallback)(function(cb) {
        attachOrCreate(options, cb);
      });
    }
    function dropAsync(options) {
      return (0, callback_1.fromCallback)(function(cb) {
        drop(options, cb);
      });
    }
  }
});

// entry.js
module.exports = require_lib();
