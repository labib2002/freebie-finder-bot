import { config } from "../../config.ts";
import type { Source } from "../types.ts";
import { egdata } from "./egdata.ts";
import { epic } from "./epic.ts";
import { gamerpower } from "./gamerpower.ts";
import { gog } from "./gog.ts";
import { lootscraper } from "./lootscraper.ts";
import { prime } from "./prime.ts";
import { steam } from "./steam.ts";

export const sources: Source[] = [epic, steam, gog, prime, ...(config.egdataKey ? [egdata] : []), lootscraper, gamerpower];
