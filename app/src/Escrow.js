
import { ethers } from 'ethers';
import './Escrow.css';

const EXPLORER = 'https://sepolia.etherscan.io';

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
    typeof a === 'string' &&
    typeof b === 'string' &&
    a.toLowerCase() === b.toLowerCase();

  const shortenAddress = (walletAddress) => {
    if (!walletAddress || typeof walletAddress !== 'string') {
      return 'Unavailable';
    }

    return `${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}`;
  };

  const formatEth = (wei) => {
    try {
      const formatted = ethers.utils.formatEther(wei || '0');
      const [whole, fraction = ''] = formatted.split('.');
      return `${whole}.${fraction.padEnd(6, '0').slice(0, 6)}`;
    } catch (error) {
      return '0.000000';
    }
  };

  const isDepositor = sameAddress(account, depositor);
  const isArbiter = sameAddress(account, arbiter);
  const isBeneficiary = sameAddress(account, beneficiary);

  const formattedBalance = formatEth(balance);
  const formattedDeposit = formatEth(value);

  // V3 permits refundRequested=true and isRefunded=true
  // after a completed refund. That is a valid terminal state.
  const hasConflictingStatus =
    isApproved && (isRefunded || refundRequested);

  let status = 'Awaiting approval';
  let statusClass = 'status-pending';
  let statusDescription = 'Funds are held in the escrow contract.';

  if (hasConflictingStatus) {
    status = 'Inconsistent state';
    statusClass = 'status-offline';
    statusDescription = 'Contract states require investigation.';
  } else if (isRefunded) {
    status = 'Refund completed';
    statusClass = 'status-refunded';
    statusDescription = 'Funds have been returned to the depositor.';
  } else if (isApproved) {
    status = 'Payment released';
    statusClass = 'status-approved';
    statusDescription = 'Funds have been released to the beneficiary.';
  } else if (!networkAvailable) {
    status = 'Network unavailable';
    statusClass = 'status-offline';
    statusDescription = 'Unable to retrieve the latest blockchain state.';
  } else if (refundRequested) {
    status = 'Refund requested';
    statusClass = 'status-refund';
    statusDescription = 'The arbiter must review the refund request.';
  }

  let role = 'Viewer';

  if (isDepositor) role = 'Depositor';
  else if (isArbiter) role = 'Arbiter';
  else if (isBeneficiary) role = 'Beneficiary';

  const canApprovePayment =
    networkAvailable &&
    !hasConflictingStatus &&
    isArbiter &&
    !isApproved &&
    !isRefunded &&
    !refundRequested;

  const canApproveRefund =
    networkAvailable &&
    !hasConflictingStatus &&
    isV3 &&
    isArbiter &&
    refundRequested &&
    !isApproved &&
    !isRefunded;

  const canRequestRefund =
    networkAvailable &&
    !hasConflictingStatus &&
    isV3 &&
    isDepositor &&
    !isApproved &&
    !isRefunded &&
    !refundRequested;

  const lifecycle = [
    {
      label: 'Created',
      complete: true
    },
    {
      label: 'Funded',
      complete: true
    },
    {
      label: isRefunded
        ? 'Refunded'
        : isApproved
          ? 'Released'
          : refundRequested
            ? 'Refund review'
            : 'Arbiter decision',
      complete: isApproved || isRefunded
    }
  ];

  return (
    <article className="escrow-card">
      <div className="escrow-card-header">
        <div className="escrow-card-heading">
          <span className="eyebrow">PACTCHAIN AGREEMENT</span>
          <span className={`version-tag ${(version || '').toLowerCase()}`}>
            {version || 'V3'}
          </span>
        </div>

        <span className={`status-tag ${statusClass}`}>
          <span className="status-dot"></span>
          {status}
        </span>
      </div>

      <div className="escrow-card-summary">
        <div className="escrow-summary-label">
          Original Deposit
        </div>

        <div className="escrow-summary-amount">
          {formattedDeposit}
          <span> ETH</span>
        </div>

        <p className="escrow-status-description">
          {statusDescription}
        </p>

        <div className="escrow-summary-meta">
          <div>
            <span>Your role</span>
            <strong>{account ? role : 'Not connected'}</strong>
          </div>

          <div>
            <span>Remaining balance</span>
            <strong>{formattedBalance} ETH</strong>
          </div>
        </div>
      </div>

      <div className="lifecycle-section">
        <div className="lifecycle-heading">
          <span>Agreement progress</span>
          <span>{isApproved || isRefunded ? 'Completed' : 'In progress'}</span>
        </div>

        <div className="lifecycle-track">
          {lifecycle.map((step, index) => (
            <div className="lifecycle-step" key={step.label}>
              <div className={`lifecycle-marker ${step.complete ? 'complete' : ''}`}>
                {step.complete ? '✓' : index + 1}
              </div>

              <span className={step.complete ? 'step-complete' : ''}>
                {step.label}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="escrow-contract-link">
        <div>
          <span className="detail-label">Contract address</span>
          <strong title={address}>{shortenAddress(address)}</strong>
        </div>

        {address && (
          <a
            href={`${EXPLORER}/address/${address}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            View on Etherscan ↗
          </a>
        )}
      </div>

      <details className="escrow-expanded">
        <summary>
          <span>View agreement details</span>
          <span className="details-arrow">⌄</span>
        </summary>

        <div className="escrow-details">
          <div className="detail-row">
            <span>Contract address</span>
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
            <span>Original deposit</span>
            <strong>{value || '0'} Wei</strong>
          </div>

          <div className="detail-row">
            <span>Current balance</span>
            <strong>{formattedBalance} ETH</strong>
          </div>

          <div className="detail-row">
            <span>Your role</span>
            <strong>{account ? role : 'Wallet not connected'}</strong>
          </div>

          <div className="detail-row">
            <span>Network</span>
            <strong>Ethereum Sepolia</strong>
          </div>
        </div>
      </details>

      <div className="escrow-actions">
        {!hasConflictingStatus && !isApproved && !isRefunded && (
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
                {isBusy ? pendingAction : 'Release Payment'}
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

        {hasConflictingStatus && (
          <p className="notice-message">
            The escrow returned an inconsistent combination of states.
            Actions have been disabled. Refresh the blockchain data
            before proceeding.
          </p>
        )}

        {!hasConflictingStatus && isApproved && (
          <p className="success-message">
            ✓ Payment has been released to the beneficiary.
          </p>
        )}

        {!hasConflictingStatus && isRefunded && (
          <p className="success-message">
            ✓ Funds have been returned to the depositor.
          </p>
        )}

        {isV3 &&
          refundRequested &&
          !isArbiter &&
          !isRefunded &&
          !isApproved &&
          !hasConflictingStatus && (
            <p className="notice-message">
              The refund request is waiting for the arbiter's decision.
            </p>
          )}

        {!networkAvailable && (
          <p className="notice-message">
            Sepolia blockchain data is currently unavailable.
            Try refreshing the dashboard.
          </p>
        )}

        {!account && !isApproved && !isRefunded && (
          <p className="action-hint">
            Connect the relevant wallet to manage this agreement.
          </p>
        )}
      </div>
    </article>
  );
}
