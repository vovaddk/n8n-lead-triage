import { readSignedRequest } from '../signature.js';

const { headers } = $input.first().json;
const raw = await this.helpers.getBinaryDataBuffer(0, 'data');
return [{ json: readSignedRequest(headers, raw.toString('utf8'), Date.now()) }];
