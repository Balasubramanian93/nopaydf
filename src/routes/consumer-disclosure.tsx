import { createFileRoute, Link } from "@tanstack/react-router";
import { LegalPage } from "@/components/site/LegalPage";
import { pageMeta } from "@/platform/meta";

export const Route = createFileRoute("/consumer-disclosure")({
  head: () =>
    pageMeta(
      "Consumer Disclosure",
      "Electronic record and signature disclosure for people signing with NoPayDF Sign.",
    ),
  component: Disclosure,
});

function Disclosure() {
  return (
    <LegalPage
      title="Consumer Disclosure"
      updated="December 1, 2026"
      intro={
        <p>
          This is the electronic record and signature disclosure for NoPayDF Sign. Someone (the
          “sender”) has asked you to sign, approve, acknowledge or fill in a document
          electronically. Please read this before you continue. When you select the button that
          completes your part (for example <strong>Click to Sign</strong>), you confirm that you
          have read it and agree to do business electronically with the sender.
        </p>
      }
      sections={[
        [
          "Who you are dealing with",
          <p>
            The agreement is between you and the sender. NoPayDF only provides the software: it
            relays the encrypted document between participants and keeps the audit trail. NoPayDF is
            not a party to the agreement and cannot read it.
          </p>,
        ],
        [
          "Electronic records and signatures",
          <p>
            By agreeing, you consent to receive the document, notices and disclosures for this
            agreement electronically, and agree that your electronic signature (a typed, drawn or
            uploaded signature, initials or other mark, together with selecting the completion
            button) has the same effect as a handwritten signature to the extent the law allows.
          </p>,
        ],
        [
          "Getting a paper copy",
          <p>
            You can download the document as a PDF at any time from the <em>Options</em> menu
            (“Download PDF”), and print it. When everyone has finished, you'll get an email with a
            link to the completed PDF and its audit report; download it then, because it is deleted
            from the relay 30 days after completion. If you want a paper copy sent to you, ask the
            sender directly — NoPayDF has no access to the document and cannot provide one. The
            sender may charge for paper copies.
          </p>,
        ],
        [
          "Withdrawing your consent",
          <p>
            You can withdraw your consent before you finish by choosing{" "}
            <em>Options → Decline to sign</em> (you can give a reason, which is shared with the
            sender) and then contacting the sender to agree another way. Withdrawing consent doesn't
            affect anything you already completed electronically. Once every participant has
            finished, the agreement is final; contact the sender if you need to change anything.
          </p>,
        ],
        [
          "Keeping your contact details up to date",
          <p>
            Notices about this agreement are sent to the email address the sender used. If it
            changes, tell the sender, who can replace you as a recipient with your new address. If
            someone else should sign instead of you, use{" "}
            <em>Options → Delegate signing to another</em>.
          </p>,
        ],
        [
          "What you need",
          <ul>
            <li>
              A current version of Chrome, Edge, Firefox or Safari on a computer, tablet or phone,
              with JavaScript enabled.
            </li>
            <li>An email account that can receive messages from the sender's notifications.</li>
            <li>A PDF reader (most browsers include one) to open, save or print the document.</li>
            <li>
              The full signing link, including the part after the <code>#</code>. That part is the
              key that decrypts the document; it never reaches our server, so if it's lost we can't
              recover it. Ask the sender to send a new link.
            </li>
          </ul>,
        ],
        [
          "Privacy",
          <p>
            How your information is handled — including the audit trail, and the optional features a
            sender can turn on — is described on the <Link to="/privacy">Privacy</Link> page. Use of
            the service is also subject to the <Link to="/terms">Terms of Use</Link>.
          </p>,
        ],
      ]}
    />
  );
}
