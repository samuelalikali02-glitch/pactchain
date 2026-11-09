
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

  const shortenAddress = (walletAddress) => {
    if (!walletAddress) return 'Unavailable';
    if (walletAddress.length <= 14) return walletAddress;

    return `${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}`;
  };

  const isDepositor = sameAddress(account, depositor);
  const isArbiter = sameAddress(account, arbiter);
  const isBeneficiary = sameAddress(account, beneficiary);

  let status = 'Awaiting approval';

  if (!networkAvailable) status = 'Local blockchain unavailable';
  else if (isRefunded) status = 'Refunded';
  else if (isApproved) status = 'Approved';
  else if (refundRequested) status = 'Refund requested';

  let statusClass = 'status-pending';

  if (!networkAvailable) statusClass = 'status-offline';
  else if (isRefunded) statusClass = 'status-refunded';
  else if (isApproved) statusClass = 'status-approved';
  else if (refundRequested) statusClass = 'status-refund';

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

  const formattedDeposit = (() => {
    try {
      return (Number(value || 0) / 1e18).toFixed(6);
    } catch {
      return '0.000000';
    }
  })();

  return (
    <article className="escrow-card">

      <div className="escrow-card-header">
        <span className={`version-tag ${(version || '').toLowerCase()}`}>
          {version}
        </span>

        <span className={`status-tag ${statusClass}`}>
          {status}
        </span>
      </div>

      <div className="escrow-card-summary">
        <div className="escrow-summary-label">
          Original Deposit
        </div>

        <div className="escrow-summary-amount">
          {formattedDeposit} ETH
        </div>

        <div className="escrow-summary-meta">
          <span>
            Your role: <strong>{account ? role : 'Not connected'}</strong>
          </span>

          <span>
            Balance: <strong>{formattedBalance.toFixed(6)} ETH</strong>
          </span>
        </div>

        <div className="escrow-contract-preview">
          <span>Contract</span>
          <strong title={address}>{shortenAddress(address)}</strong>
        </div>
      </div>

      <details className="escrow-expanded">
        <summary>View Agreement Details</summary>

        <div className="escrow-details">

          <div className="detail-row">
            <span>Contract Address</span>
            <strong title={address}>{address || 'Unavailable'}</strong>
          </div>

          <div className="detail-row">
            <span>Depositor</span>
            <strong title={depositor}>{depositor || 'Unavailable'}</strong>
          </div>

          <div className="detail-row">
            <span>Arbiter</span>
            <strong title={arbiter}>{arbiter || 'Unavailable'}</strong>
          </div>

          <div className="detail-row">
            <span>Beneficiary</span>
            <strong title={beneficiary}>{beneficiary || 'Unavailable'}</strong>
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
      </details>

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
