import type {
	IDataObject,
	JsonObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { addressOf, extractEmails } from './emails';
import { NodeApiError, NodeConnectionTypes, NodeOperationError, sleep } from 'n8n-workflow';

// valid_catchall is retired; it is kept here only so older results stay in the safe band.
const SAFE = ['valid', 'alias', 'valid_catchall'];
const AVOID = ['invalid', 'spamtrap', 'disposable', 'blacklisted', 'complainer', 'spambot', 'inbox_full', 'no_reply'];
const BANDS = ['safe', 'avoid', 'judgement'];

function band(status: string): string {
	if (SAFE.includes(status)) return 'safe';
	if (AVOID.includes(status)) return 'avoid';
	// catchall, risky, risky_legacy, unknown, and any verdict added to the API later.
	return 'judgement';
}

export class Smtping implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'SMTPing',
		name: 'smtping',
		icon: { light: 'file:smtping.svg', dark: 'file:smtping.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Verify email addresses with SMTPing',
		defaults: { name: 'SMTPing' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'smtpingApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Email', value: 'email' },
					{ name: 'Check', value: 'check' },
					{ name: 'Domain', value: 'domain' },
					{ name: 'Bulk Job', value: 'bulk' },
					{ name: 'Account', value: 'account' },
				],
				default: 'email',
			},

			// ── Email ──
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['email'] } },
				options: [
					{
						name: 'Verify',
						value: 'verify',
						description: 'Full verification: syntax, DNS, mailbox and every threat list',
						action: 'Verify an email address',
					},
					{
						name: 'Offline Check',
						value: 'offline',
						description:
							'No mailbox contact: threat lists, syntax, MX and earlier verdicts only. Costs 1 credit for a reject or an earlier verdict, 0 for unknown. Needs 1 available credit.',
						action: 'Check an email address offline',
					},
				],
				default: 'verify',
			},

			// ── Check ──
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['check'] } },
				options: [
					{ name: 'Complainer', value: 'complainer', description: 'History of marking mail as spam', action: 'Check complainer list' },
					{ name: 'Disposable', value: 'disposable', description: 'Temporary or throwaway address', action: 'Check disposable list' },
					{ name: 'Spambot', value: 'spambot', description: 'Automated clicking and fake engagement', action: 'Check spambot list' },
					{ name: 'Spamtrap', value: 'spamtrap', description: 'Address that exists only to catch senders', action: 'Check spamtrap list' },
				],
				default: 'spamtrap',
			},

			// ── Domain ──
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['domain'] } },
				options: [
					{
						name: 'Catch-All Check',
						value: 'catchall',
						description: 'Whether the domain accepts mail for any address. Costs 1 credit for a new answer, 0 when cached or unknown.',
						action: 'Check whether a domain is catch all',
					},
				],
				default: 'catchall',
			},

			// ── Bulk ──
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['bulk'] } },
				options: [
					{ name: 'Submit', value: 'submit', description: 'Send a list of addresses as one job', action: 'Submit a bulk job' },
					{
						name: 'Get Status',
						value: 'status',
						description: 'Progress of a job: processed, total and remaining addresses, queue position',
						action: 'Get bulk job status',
					},
					{
						name: 'List Jobs',
						value: 'list',
						description: 'Jobs of the account from every source, newest first, one item per job',
						action: 'List bulk jobs',
					},
					{ name: 'Get Results', value: 'result', description: 'Results of a finished job, one item per address', action: 'Get bulk job results' },
				],
				default: 'submit',
			},

			// ── Account ──
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['account'] } },
				options: [
					{ name: 'Get Credits', value: 'credits', description: 'Remaining credit balance', action: 'Get credit balance' },
				],
				default: 'credits',
			},

			// ── Fields ──
			{
				displayName: 'Email',
				name: 'email',
				type: 'string',
				placeholder: 'name@example.com',
				default: '',
				required: true,
				displayOptions: { show: { resource: ['email', 'check'] } },
			},
			{
				displayName: 'Domain or Email',
				name: 'domain',
				type: 'string',
				placeholder: 'example.com',
				default: '',
				required: true,
				description: 'A domain, or an email address whose domain is checked',
				displayOptions: { show: { resource: ['domain'], operation: ['catchall'] } },
			},
			{
				displayName: 'Emails Source',
				name: 'source',
				type: 'options',
				displayOptions: { show: { resource: ['bulk'], operation: ['submit'] } },
				options: [
					{ name: 'All Input Items (One Job)', value: 'items', description: 'Collect one address per input item and submit them together' },
					{ name: 'List Field', value: 'list', description: 'A single field holding an array, or text separated by commas or new lines' },
				],
				default: 'items',
			},
			{
				displayName: 'Email Field',
				name: 'emailField',
				type: 'string',
				default: 'email',
				required: true,
				description: 'Name of the field that holds the address in each input item',
				displayOptions: { show: { resource: ['bulk'], operation: ['submit'], source: ['items'] } },
			},
			{
				displayName: 'Emails',
				name: 'emails',
				type: 'string',
				typeOptions: { rows: 4 },
				default: '',
				required: true,
				placeholder: 'a@example.com, b@example.com',
				displayOptions: { show: { resource: ['bulk'], operation: ['submit'], source: ['list'] } },
			},
			{
				displayName: 'Wait for Results',
				name: 'wait',
				type: 'boolean',
				default: false,
				description: 'Whether to poll the job until it finishes and output one item per address. Leave off for large lists and use Get Status / Get Results later.',
				displayOptions: { show: { resource: ['bulk'], operation: ['submit'] } },
			},
			{
				displayName: 'Max Wait (Minutes)',
				name: 'maxWait',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 120 },
				default: 15,
				displayOptions: { show: { resource: ['bulk'], operation: ['submit'], wait: [true] } },
			},
			{
				displayName: 'Job ID',
				name: 'jobId',
				type: 'string',
				default: '',
				required: true,
				displayOptions: { show: { resource: ['bulk'], operation: ['status', 'result'] } },
			},
			{
				displayName: 'Status',
				name: 'jobStatus',
				type: 'options',
				options: [
					{ name: 'All', value: 'all' },
					{ name: 'Failed', value: 'failed' },
					{ name: 'Preparing', value: 'preparing', description: 'Waiting to start' },
					{ name: 'Running', value: 'running' },
					{ name: 'Succeeded', value: 'succeeded' },
				],
				default: 'all',
				description: 'Only list jobs in this state',
				displayOptions: { show: { resource: ['bulk'], operation: ['list'] } },
			},
			{
				displayName: 'Page',
				name: 'page',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1,
				description: 'Page number, starting at 1',
				displayOptions: { show: { resource: ['bulk'], operation: ['list'] } },
			},
			{
				displayName: 'Page Size',
				name: 'pageSize',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 100 },
				default: 20,
				description: 'Number of jobs per page (1 to 100)',
				displayOptions: { show: { resource: ['bulk'], operation: ['list'] } },
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { resource: ['email', 'bulk'], operation: ['verify', 'submit', 'result'] } },
				options: [
					{
						displayName: 'Add Band Field',
						name: 'addBand',
						type: 'boolean',
						default: true,
						description: 'Whether to add a "band" field (safe, avoid, judgement) for easy routing with an IF or Switch node',
					},
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];
		const credentials = await this.getCredentials('smtpingApi');
		const baseUrl = String(credentials.baseUrl || 'https://api.smtping.com/api/v1').replace(/\/+$/, '');
		const resource = this.getNodeParameter('resource', 0) as string;
		const operation = this.getNodeParameter('operation', 0) as string;

		const call = async (method: IHttpRequestMethods, path: string, body?: IDataObject, itemIndex = 0): Promise<any> => {
			const options: IHttpRequestOptions = {
				method,
				url: baseUrl + path,
				json: true,
				timeout: 60000,
				headers: { Accept: 'application/json', 'User-Agent': 'n8n-nodes-smtping/0.4.1' },
			};
			if (body) options.body = body;
			try {
				return await this.helpers.httpRequestWithAuthentication.call(this, 'smtpingApi', options);
			} catch (error) {
				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex });
			}
		};

		const withBand = (row: IDataObject, i: number): IDataObject => {
			const opts = this.getNodeParameter('options', i, {}) as IDataObject;
			// The API decides the band; it is derived from the status only when a response has none.
			if (opts.addBand !== false && typeof row.status === 'string' && !BANDS.includes(String(row.band))) row.band = band(row.status);
			return row;
		};

		const fetchResults = async (jobId: string, i: number): Promise<INodeExecutionData[]> => {
			const rows = await call('GET', `/verify/bulk/${encodeURIComponent(jobId)}/result`, undefined, i);
			const list: IDataObject[] = Array.isArray(rows) ? rows : (rows?.results ?? []);
			return list.map((r) => ({ json: withBand({ jobId, ...r }, i), pairedItem: { item: i } }));
		};

		// Bulk submit from all items runs once for the whole input.
		if (resource === 'bulk' && operation === 'submit') {
			const allItems = items.map((_, index) => ({ item: index }));
			const source = this.getNodeParameter('source', 0) as string;
			let emails: string[] = [];
			if (source === 'items') {
				const field = this.getNodeParameter('emailField', 0) as string;
				emails = items.map((it) => addressOf((it.json as IDataObject)[field]));
			} else {
				const raw = this.getNodeParameter('emails', 0) as unknown;
				emails = Array.isArray(raw) ? raw.map(addressOf) : extractEmails(raw);
			}
			emails = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))];
			if (!emails.length) throw new NodeOperationError(this.getNode(), 'No valid email address found in the input.');
			if (emails.length > 100000) throw new NodeOperationError(this.getNode(), 'A bulk job accepts up to 100,000 addresses. Split the input.');

			const job = await call('POST', '/verify/bulk', { emails });
			const jobId = String(job?.jobId ?? '');
			if (!jobId) throw new NodeOperationError(this.getNode(), 'The API did not return a job ID.');

			if (!(this.getNodeParameter('wait', 0) as boolean)) {
				return [[{ json: { jobId, status: job.status ?? 'Preparing', totalEmails: emails.length }, pairedItem: allItems }]];
			}

			const deadline = Date.now() + (this.getNodeParameter('maxWait', 0) as number) * 60000;
			let delay = 5000;
			while (Date.now() < deadline) {
				await sleep(delay);
				delay = Math.min(delay * 1.5, 30000);
				let st: IDataObject;
				try {
					st = await call('GET', `/verify/bulk/${encodeURIComponent(jobId)}`);
				} catch (e) {
					const code = Number((e as any)?.httpCode ?? 0);
					if (code === 409 || code === 429 || code >= 500 || code === 0) continue;
					throw new NodeApiError(this.getNode(), e as JsonObject);
				}
				if (st.status === 'Succeeded') return [await fetchResults(jobId, 0)];
				if (st.status === 'Failed' || st.status === 'Cancelled') {
					throw new NodeOperationError(this.getNode(), `Job ${jobId} ${String(st.status).toLowerCase()}${st.errorMessage ? ': ' + st.errorMessage : ''}`);
				}
			}
			return [[{ json: { jobId, status: 'Processing', timedOut: true, totalEmails: emails.length }, pairedItem: allItems }]];
		}

		for (let i = 0; i < items.length; i++) {
			try {
				if (resource === 'email' && operation === 'offline') {
					const email = String(this.getNodeParameter('email', i) ?? '').trim();
					if (!email) throw new NodeOperationError(this.getNode(), 'Email is empty.', { itemIndex: i });
					// Output unchanged: no band field on offline results.
					const res = await call('POST', '/verify/offline', { email }, i);
					out.push({ json: res, pairedItem: { item: i } });
				} else if (resource === 'domain') {
					const value = String(this.getNodeParameter('domain', i) ?? '').trim();
					if (!value) throw new NodeOperationError(this.getNode(), 'Domain or email is empty.', { itemIndex: i });
					const body = value.includes('@') ? { email: value } : { domain: value };
					const res = await call('POST', '/checks/catchall', body, i);
					out.push({ json: res, pairedItem: { item: i } });
				} else if (resource === 'email') {
					const email = (this.getNodeParameter('email', i) as string).trim();
					const res = await call('POST', '/verify/single', { email }, i);
					out.push({ json: withBand(res, i), pairedItem: { item: i } });
				} else if (resource === 'check') {
					const email = (this.getNodeParameter('email', i) as string).trim();
					const res = await call('POST', `/checks/${operation}`, { email }, i);
					out.push({ json: { email, check: operation, ...res }, pairedItem: { item: i } });
				} else if (resource === 'bulk' && operation === 'list') {
					const status = this.getNodeParameter('jobStatus', i, 'all') as string;
					const page = Math.max(1, Math.floor(Number(this.getNodeParameter('page', i, 1)) || 1));
					const pageSize = Math.min(100, Math.max(1, Math.floor(Number(this.getNodeParameter('pageSize', i, 20)) || 20)));
					const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
					if (status && status !== 'all') query.set('status', status);
					const res = await call('GET', `/verify/bulk?${query.toString()}`, undefined, i);
					const jobs: IDataObject[] = Array.isArray(res?.items) ? res.items : [];
					// One item per job; the page info rides along on each item.
					const pageInfo = { page: res?.page ?? page, pageSize: res?.pageSize ?? pageSize, totalCount: res?.totalCount ?? 0, totalPages: res?.totalPages ?? 0 };
					for (const job of jobs) out.push({ json: { ...job, pageInfo }, pairedItem: { item: i } });
				} else if (resource === 'bulk') {
					const jobId = (this.getNodeParameter('jobId', i) as string).trim();
					if (operation === 'status') {
						const res = await call('GET', `/verify/bulk/${encodeURIComponent(jobId)}`, undefined, i);
						out.push({ json: { jobId, ...res }, pairedItem: { item: i } });
					} else {
						out.push(...(await fetchResults(jobId, i)));
					}
				} else if (resource === 'account') {
					const res = await call('GET', '/credits', undefined, i);
					out.push({ json: res, pairedItem: { item: i } });
					break; // One balance is enough, whatever the input size.
				}
			} catch (error) {
				if (this.continueOnFail()) {
					out.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}
		return [out];
	}
}
