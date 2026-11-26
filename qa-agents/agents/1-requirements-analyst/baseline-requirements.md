# Baseline requirements for any website

General standards that apply to every site, whatever its own documents say. They are
included as a requirement source in every run (turn off with `"baselineRequirements": false`
in qa.config.json). The Requirements Analyst uses the ones that apply to the site; a rule
that doesn't apply (for example BL-10 on a site that only runs locally) is left out with
a one-line reason. These are standards, not guesses, so they need no confirmation.

## Pages and errors

BL-1. Every page linked from the site's navigation, header or footer loads without an error: the HTTP status is below 400.

BL-2. No page returns a server error (HTTP status 500 or above) during normal use.

BL-3. No page logs an uncaught JavaScript error to the browser console while loading or during normal use.

BL-4. An address that does not exist shows a "not found" page with HTTP status 404 and a link back to the site.

BL-5. Every page has a non-empty title, and no two different pages share the same title.

## Accessibility (WCAG 2.1 AA)

BL-6. Every page has zero axe-core violations with impact "serious" or "critical" when checked against WCAG 2.1 A and AA.

BL-7. Every image that conveys information has a text alternative.

BL-8. Every form field and every button has an accessible name.

BL-9. Every interactive element can be reached and used with the keyboard alone, and the focused element is visibly marked.

## Security and transport

BL-10. A site on the public internet is served over HTTPS, and its http:// address redirects to https://.

## Forms

BL-11. Submitting a form with a required field left empty does not submit it and shows a message next to or about that field.

BL-12. A form submitted with valid data shows a confirmation that it was received, or takes the user to the next step.

## Layout

BL-13. At a viewport 375 pixels wide, no page scrolls horizontally and no text or control is cut off.

## Shops (only if the site sells products)

BL-14. The price of a product is the same on the product page, in the cart and in the order summary before payment.

BL-15. Adding a product to the cart increases the cart count shown on the page, and removing it decreases the count.

BL-16. The cart total equals the sum of each line's price times its quantity, before shipping, taxes and discounts.
