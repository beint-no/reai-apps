// @ts-check
import { handle as app_24nettbutikk } from './worker/apps/24nettbutikk/index.js';
import { handle as app_4human } from './worker/apps/4human/index.js';
import { handle as app_abax } from './worker/apps/abax/index.js';
import { handle as app_aksjonaer } from './worker/apps/aksjonaer/index.js';
import { handle as app_amendo } from './worker/apps/amendo/index.js';
import { handle as app_autogear } from './worker/apps/autogear/index.js';
import { handle as app_baemingo } from './worker/apps/baemingo/index.js';
import { handle as app_bikedesk } from './worker/apps/bikedesk/index.js';
import { handle as app_billetto } from './worker/apps/billetto/index.js';
import { handle as app_busy } from './worker/apps/busy/index.js';
import { handle as app_caspeco } from './worker/apps/caspeco/index.js';
import { handle as app_control_forms } from "./worker/apps/control-forms/index.js";
import { handle as app_clockify } from './worker/apps/clockify/index.js';
import { handle as app_contracting } from './worker/apps/contracting/index.js';
import { handle as app_dintero } from './worker/apps/dintero/index.js';
import { handle as app_driversnote } from './worker/apps/driversnote/index.js';
import { handle as app_dmp } from './worker/apps/dmp/index.js';
import { handle as app_duell } from './worker/apps/duell/index.js';
import { handle as app_easypractice } from './worker/apps/easypractice/index.js';
import { handle as app_edi_orders } from './worker/apps/edi-orders/index.js';
import { handle as app_eduadmin } from './worker/apps/eduadmin/index.js';
import { handle as app_extendago } from './worker/apps/extendago/index.js';
import { handle as app_favrit } from './worker/apps/favrit/index.js';
import { handle as app_fazile } from './worker/apps/fazile/index.js';
import { handle as app_flow_retail } from './worker/apps/flow-retail/index.js';
import { handle as app_fonn } from './worker/apps/fonn/index.js';
import { handle as app_front_systems } from './worker/apps/front-systems/index.js';
import { handle as app_handyman } from './worker/apps/handyman/index.js';
import { handle as app_harvest } from './worker/apps/harvest/index.js';
import { handle as app_hiiretail } from './worker/apps/hiiretail/index.js';
import { handle as app_holte } from './worker/apps/holte/index.js';
import { handleHubSpot as app_hubspot } from './worker/apps/hubspot/index.js';
import { handle as app_huma } from './worker/apps/huma/index.js';
import { handle as app_husleie } from './worker/apps/husleie/index.js';
import { handleHybel as app_hybel } from './worker/apps/hybel/index.js';
import { handle as app_infosoft } from './worker/apps/infosoft/index.js';
import { handle as app_klarna } from './worker/apps/klarna/index.js';
import { handle as app_kustom } from './worker/apps/kustom/index.js';
import { handle as app_kvalitetskontroll } from './worker/apps/kvalitetskontroll/index.js';
import { handle as app_letsreg } from './worker/apps/letsreg/index.js';
import { handle as app_lime } from './worker/apps/lime/index.js';
import { handle as app_magento } from './worker/apps/magento/index.js';
import { handle as app_mapon } from './worker/apps/mapon/index.js';
import { handle as app_mirakl } from './worker/apps/mirakl/index.js';
import { handle as app_mollie } from './worker/apps/mollie/index.js';
import { handle as app_muntra } from './worker/apps/muntra/index.js';
import { handle as app_mynt } from './worker/apps/mynt/index.js';
import { handle as app_mystore } from './worker/apps/mystore/index.js';
import { handle as app_nets } from './worker/apps/nets/index.js';
import { handle as app_nexudus } from './worker/apps/nexudus/index.js';
import { handle as app_nshift } from './worker/apps/nshift/index.js';
import { handle as app_odoo } from './worker/apps/odoo/index.js';
import { handle as app_officernd } from './worker/apps/officernd/index.js';
import { handle as app_ongoing_wms } from './worker/apps/ongoing-wms/index.js';
export { OngoingWmsSync } from './worker/apps/ongoing-wms/sync-do.js';
import { handle as app_opera_cloud } from './worker/apps/opera-cloud/index.js';
import { handle as app_ordrestyring } from './worker/apps/ordrestyring/index.js';
import { handle as app_paddle } from './worker/apps/paddle/index.js';
import { handle as app_paypal } from './worker/apps/paypal/index.js';
import { handle as app_pindena } from './worker/apps/pindena/index.js';
import { handlePipedrive as app_pipedrive } from './worker/apps/pipedrive/index.js';
import { handle as app_planday } from './worker/apps/planday/index.js';
import { handle as app_pleo } from './worker/apps/pleo/index.js';
import { handle as app_prestashop } from './worker/apps/prestashop/index.js';
import { handle as app_prodsys } from './worker/apps/prodsys/index.js';
import { handle as app_proresult } from './worker/apps/proresult/index.js';
import { handle as app_pdf_protect } from './worker/apps/pdf-protect/index.js';
import { handle as app_svenn } from './worker/apps/svenn/index.js';
export { SvennTimesheetWrite } from './worker/apps/svenn/timesheet-write.js';
import { handle as app_proteria } from './worker/apps/proteria/index.js';
import { handle as app_physica } from './worker/apps/physica/index.js';
import { handle as app_psykbase } from './worker/apps/psykbase/index.js';
import { handle as app_qliro } from './worker/apps/qliro/index.js';
import { handle as app_qondor } from './worker/apps/qondor/index.js';
import { handle as app_quinyx } from './worker/apps/quinyx/index.js';
import { handle as app_rackbeat } from './worker/apps/rackbeat/index.js';
import { handle as app_rafisklaget } from './worker/apps/rafisklaget/index.js';
import { handleRecMan as app_recman } from './worker/apps/recman/index.js';
import { handle as app_restolution } from './worker/apps/restolution/index.js';
import { handle as app_revolut } from './worker/apps/revolut/index.js';
import { handle as app_salesforce } from './worker/apps/salesforce/index.js';
import { handle as app_sendregning } from './worker/apps/sendregning/index.js';
import { handle as app_servicebridge } from './worker/apps/servicebridge/index.js';
import { handle as app_severa } from './worker/apps/severa/index.js';
import { handle as app_sharefox } from './worker/apps/sharefox/index.js';
import { handle as app_shopware } from './worker/apps/shopware/index.js';
import { handle as app_sitoo } from './worker/apps/sitoo/index.js';
import { handle as app_skattefunn } from './worker/apps/skattefunn/index.js';
import { handle as app_smartdok } from './worker/apps/smartdok/index.js';
import { handle as app_speedycraft } from './worker/apps/speedycraft/index.js';
import { handle as app_spense } from './worker/apps/spense/index.js';
import { handle as app_squarespace } from './worker/apps/squarespace/index.js';
import { handleStripe as app_stripe } from './worker/apps/stripe/index.js';
import { handle as app_sumup } from './worker/apps/sumup/index.js';
import { handle as app_superoffice } from './worker/apps/superoffice/index.js';
import { handle as app_svea } from './worker/apps/svea/index.js';
import { handle as app_tamigo } from './worker/apps/tamigo/index.js';
import { handle as app_teamtailor } from './worker/apps/teamtailor/index.js';
import { handle as app_telaris } from './worker/apps/telaris/index.js';
import { handle as app_ticketco } from './worker/apps/ticketco/index.js';
import { handle as app_tidsbanken } from './worker/apps/tidsbanken/index.js';
import { handle as app_timelog } from './worker/apps/timelog/index.js';
import { handle as app_timely } from './worker/apps/timely/index.js';
import { handle as app_toggl } from './worker/apps/toggl/index.js';
import { handle as app_two } from './worker/apps/two/index.js';
import { handle as app_upsales } from './worker/apps/upsales/index.js';
import { handle as app_viatracks } from './worker/apps/viatracks/index.js';
import { handle as app_vipps } from './worker/apps/vipps/index.js';
import { handle as app_walley } from './worker/apps/walley/index.js';
import { handle as app_webcrm } from './worker/apps/webcrm/index.js';
import { handle as app_wix } from './worker/apps/wix/index.js';
import { handle as app_workfeed } from './worker/apps/workfeed/index.js';
import { handle as app_younium } from './worker/apps/younium/index.js';
import { handle as app_zettle } from './worker/apps/zettle/index.js';
import { handleAuth } from './worker/lib/auth.js';
import { HttpError, errorResponse, withAppHeaders } from './worker/lib/http.js';

/**
 * 1-to-1 route dispatch map: every external integration lives in its own isolated file
 * under web/worker/apps/<slug>.js.
 * @type {Record<string, (request: Request, env: import('./worker/lib/types.d.ts').Env) => Promise<Response> | Response>}
 */
const ROUTES = {
  '24nettbutikk': app_24nettbutikk,
  '4human': app_4human,
  'abax': app_abax,
  'aksjonaer': app_aksjonaer,
  'amendo': app_amendo,
  'autogear': app_autogear,
  'baemingo': app_baemingo,
  'bikedesk': app_bikedesk,
  'billetto': app_billetto,
  'busy': app_busy,
  'caspeco': app_caspeco,
  'clockify': app_clockify,
  'control-forms': app_control_forms,
  'contracting': app_contracting,
  'dintero': app_dintero,
  'driversnote': app_driversnote,
  'dmp': app_dmp,
  'duell': app_duell,
  'easypractice': app_easypractice,
  'edi-orders': app_edi_orders,
  'eduadmin': app_eduadmin,
  'extendago': app_extendago,
  'favrit': app_favrit,
  'fazile': app_fazile,
  'flow-retail': app_flow_retail,
  'fonn': app_fonn,
  'front-systems': app_front_systems,
  'handyman': app_handyman,
  'harvest': app_harvest,
  'hiiretail': app_hiiretail,
  'holte': app_holte,
  'hubspot': app_hubspot,
  'huma': app_huma,
  'husleie': app_husleie,
  'hybel': app_hybel,
  'infosoft': app_infosoft,
  'klarna': app_klarna,
  'kustom': app_kustom,
  'kvalitetskontroll': app_kvalitetskontroll,
  'letsreg': app_letsreg,
  'lime': app_lime,
  'magento': app_magento,
  'mapon': app_mapon,
  'mirakl': app_mirakl,
  'mollie': app_mollie,
  'muntra': app_muntra,
  'mynt': app_mynt,
  'mystore': app_mystore,
  'nets': app_nets,
  'nexudus': app_nexudus,
  'nshift': app_nshift,
  'odoo': app_odoo,
  'officernd': app_officernd,
  'ongoing-wms': app_ongoing_wms,
  'opera-cloud': app_opera_cloud,
  'ordrestyring': app_ordrestyring,
  'paddle': app_paddle,
  'paypal': app_paypal,
  'pindena': app_pindena,
  'pipedrive': app_pipedrive,
  'planday': app_planday,
  'pleo': app_pleo,
  'prestashop': app_prestashop,
  'prodsys': app_prodsys,
  'proresult': app_proresult,
  'pdf-protect': app_pdf_protect,
  'proteria': app_proteria,
  'physica': app_physica,
  'psykbase': app_psykbase,
  'qliro': app_qliro,
  'qondor': app_qondor,
  'quinyx': app_quinyx,
  'rackbeat': app_rackbeat,
  'rafisklaget': app_rafisklaget,
  'recman': app_recman,
  'restolution': app_restolution,
  'revolut': app_revolut,
  'salesforce': app_salesforce,
  'sendregning': app_sendregning,
  'servicebridge': app_servicebridge,
  'severa': app_severa,
  'sharefox': app_sharefox,
  'shopware': app_shopware,
  'sitoo': app_sitoo,
  'skattefunn': app_skattefunn,
  'smartdok': app_smartdok,
  'speedycraft': app_speedycraft,
  'spense': app_spense,
  'squarespace': app_squarespace,
  'stripe': app_stripe,
  'sumup': app_sumup,
  'superoffice': app_superoffice,
  'svea': app_svea,
  'svenn': app_svenn,
  'tamigo': app_tamigo,
  'teamtailor': app_teamtailor,
  'telaris': app_telaris,
  'ticketco': app_ticketco,
  'tidsbanken': app_tidsbanken,
  'timelog': app_timelog,
  'timely': app_timely,
  'toggl': app_toggl,
  'two': app_two,
  'upsales': app_upsales,
  'viatracks': app_viatracks,
  'vipps': app_vipps,
  'walley': app_walley,
  'webcrm': app_webcrm,
  'wix': app_wix,
  'workfeed': app_workfeed,
  'younium': app_younium,
  'zettle': app_zettle,
};

/** Retired apps that duplicated the ReAI UI; old links land on the catalog. */
const RETIRED = new Set(['close-check', 'inkasso', 'kravia', 'brreg-leads', 'accountant-hub', 'assets', 'gift-cards', 'mrr', 'stock-count', 'ads-spend', 'acubiz', 'airbnb', 'aspit', 'autonet', 'autopass', 'checkin', 'cordel', 'fenistra', 'fixit', 'fresha', 'hano', 'hoopla', 'ledigtime', 'lightspeed', 'logistra', 'membro', 'mews', 'milient', 'minuba', 'munu', 'opter', 'opus-dental', 'pasientsky', 'pckasse', 'propely', 'quickorder', 'simployer', 'spond-rubic', 'susoft', 'timma', 'unibo', 'visbook', 'wolt-foodora', 'z-report', 'tripletex-migrate', 'fiken-migrate', 'automations', 'export', 'budget', 'power-bi', 'saft', 'poweroffice-migrate', '24sevenoffice-migrate', 'import']);

/**
 * @param {Request} request
 * @param {import('./worker/lib/types.d.ts').Env} env
 * @param {string} pathname
 */
async function handleApp(request, env, pathname) {
  try {
    if (pathname.startsWith('/app/auth/')) return await handleAuth(request, env);
    if (pathname.startsWith('/app/shared/')) return await env.ASSETS.fetch(request);
    if (pathname === '/app' || pathname === '/app/') return Response.redirect(new URL('/en/web-apps/', request.url), 302);

    const segment = pathname.slice(5).split('/')[0] ?? '';
    if (RETIRED.has(segment)) return Response.redirect(new URL('/en/web-apps/', request.url), 301);
    const handler = Object.hasOwn(ROUTES, segment) ? ROUTES[segment] : undefined;
    return handler ? await handler(request, env) : errorResponse('Unknown app route.', 404);
  } catch (err) {
    if (err instanceof HttpError) return errorResponse(err.message, err.status);
    return errorResponse(err instanceof Error ? err.message : 'Unexpected server error.', 500);
  }
}

/**
 * Single Cloudflare Worker for apps.reai.no.
 * Everything outside /app/* is pure static assets served directly by Cloudflare edge.
 * @type {ExportedHandler<import('./worker/lib/types.d.ts').Env>}
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/app' || url.pathname.startsWith('/app/')) {
      const response = withAppHeaders(await handleApp(request, env, url.pathname), url.protocol === 'https:');
      if (url.pathname === '/app/physica/' && request.method === 'GET') {
        const policy = response.headers.get('content-security-policy');
        if (policy) response.headers.set('content-security-policy', policy.replace("connect-src 'self'", "connect-src 'self' https://system.physica.no/api/v1/invoices"));
      }
      return response;
    }
    return env.ASSETS.fetch(request);
  },
};
