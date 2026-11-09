
import './Escrow.css';

export default function Escrow({
  address,
  depositor,
  arbiter,
  beneficiary,
  value,
  balance,
  isApproved,
  refundRequested,
  isRefunded,
  version,
  networkAvailable,
  account,
  pendingAction,
  handleApprove,
  handleRequestRefund,
  handleApproveRefund
}) {
  const isV3 = version === 'V3';
  const isBusy = Boolean(pendingAction);

  const sameAddress = (a, b) =>
    Boolean(a && b) && a.toLowerCase() === b.toLowerCase();

  const isDepositor = sameAddress(account, depositor);
  const isArbiter = sameAddress(account, arbiter);
  const isBeneficiary = sameAddress(account, beneficiary);

  let status = 'Awaiting approval';

  if (!networkAvailable) status = 'Local blockchain unavailable';
  else if (isRefunded) status = 'Refunded';
  else if (isApproved) status = 'Approved';
  else if (refundRequested) status = 'Refund requested';

  let role = 'Viewer';

  if (isDepositor) role = 'Depositor';
  else if (isArbiter) role = 'Arbiter';
  else if (isBeneficiary) role = 'Beneficiary';

  const canApprovePayment =
    networkAvailable &&
    isArbiter &&
    !isApproved &&
    !isRefunded &&
    !refundRequested;

  const canApproveRefund =
    networkAvailable &&
    isV3 &&
    isArbiter &&
    refundRequested &&
    !isApproved &&
    !isRefunded;

  const canRequestRefund =
    networkAvailable &&
    isV3 &&
    isDepositor &&
    !isApproved &&
    !isRefunded &&
    !refundRequested;

  const formattedBalance = (() => {
    try {
      return Number(balance || 0) / 1e18;
    } catch {
      return 0;
    }
  })();

  return (
    <article className="escrow-card">
      <div className="escrow-card-header">
        <span className={`version-tag ${version.toLowerCase()}`}>
          {version}
        </span>
        <span className={`status-tag ${
          isRefunded ? 'status-refunded' :
          isApproved ? 'status-approved' :
          refundRequested ? 'status-refund' :
          'status-pending'
        }`}>
          {status}
        </span>
      </div>

      <div className="escrow-details">
        <div className="detail-row">
          <span>Contract Address</span>
          <strong>{address}</strong>
        </div>

        <div className="detail-row">
          <span>Depositor</span>
          <strong>{depositor}</strong>
        </div>

        <div className="detail-row">
          <span>Arbiter</span>
          <strong>{arbiter}</strong>
        </div>

        <div className="detail-row">
          <span>Beneficiary</span>
          <strong>{beneficiary}</strong>
        </div>

        <div className="detail-row">
          <span>Original Deposit</span>
          <strong>{value} Wei</strong>
        </div>

        <div className="detail-row">
          <span>Current Balance</span>
          <strong>{formattedBalance.toFixed(6)} ETH</strong>
        </div>

        <div className="detail-row role-row">
          <span>Your Role</span>
          <strong>{account ? role : 'Wallet not connected'}</strong>
        </div>
      </div>

      <div className="escrow-actions">
        {!isApproved && !isRefunded && (
          <>
            {canRequestRefund && (
              <button
                type="button"
                className="action-button refund-button"
                onClick={handleRequestRefund}
                disabled={isBusy}
              >
                {isBusy ? pendingAction : 'Request Refund'}
              </button>
            )}

            {canApprovePayment && (
              <button
                type="button"
                className="action-button approve-button"
                onClick={handleApprove}
                disabled={isBusy}
              >
                {isBusy ? pendingAction : 'Approve Payment'}
              </button>
            )}

            {canApproveRefund && (
              <button
                type="button"
                className="action-button approve-button"
                onClick={handleApproveRefund}
                disabled={isBusy}
              >
                {isBusy ? pendingAction : 'Approve Refund'}
              </button>
            )}
          </>
        )}

        {isApproved && (
          <p className="success-message">
            Payment has been released to the beneficiary.
          </p>
        )}

        {isRefunded && (
          <p className="success-message">
            Funds have been returned to the depositor.
          </p>
        )}

        {isV3 && refundRequested && !isArbiter && !isRefunded && (
          <p className="notice-message">
            Waiting for the arbiter to approve the refund.
          </p>
        )}

        {!networkAvailable && (
          <p className="notice-message">
            Connect to Hardhat Local (31337) to perform escrow actions.
          </p>
        )}
      </div>
    </article>
  );
}
