import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { JSX, useEffect, useState } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import "./App.css";
import { useAccount, useSignMessage } from 'wagmi';

// FHE encryption/decryption simulation functions
const FHEEncryptNumber = (value: number): string => `FHE-${btoa(value.toString())}`;
const FHEDecryptNumber = (encryptedData: string): number => 
  encryptedData.startsWith('FHE-') ? parseFloat(atob(encryptedData.substring(4))) : 0;
const generatePublicKey = () => `0x${Array(20).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('')}`;

// 功能池子中随机选择的功能
// 选择的功能：数据统计、用户操作历史记录、搜索 & 筛选功能、状态图/流程图、系统公告/通知中心

interface BudgetItem {
  id: string;
  name: string;
  allocatedAmount: number;
  encryptedAmount: string;
  actualSpent: number;
  budgetCategory: string;
  isEncrypted: boolean;
  createdAt: number;
}

interface UserAction {
  type: 'view' | 'encrypt' | 'decrypt' | 'allocate' | 'audit';
  timestamp: number;
  details: string;
}

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [budgetItems, setBudgetItems] = useState<BudgetItem[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showEncryptModal, setShowEncryptModal] = useState(false);
  const [showDecryptModal, setShowDecryptModal] = useState(false);
  const [selectedItem, setSelectedItem] = useState<BudgetItem | null>(null);
  const [transactionStatus, setTransactionStatus] = useState<{
    visible: boolean;
    status: "pending" | "success" | "error";
    message: string;
  }>({ visible: false, status: "pending", message: "" });
  
  // 用户操作历史
  const [userActions, setUserActions] = useState<UserAction[]>([]);
  
  // 搜索和筛选
  const [searchTerm, setSearchTerm] = useState('');
  const [filterCategory, setFilterCategory] = useState('all');
  const [showNotifications, setShowNotifications] = useState(true);

  // 初始化
  useEffect(() => {
    initializeApp().finally(() => setLoading(false));
  }, []);

  // 应用初始化
  const initializeApp = async () => {
    try {
      const contract = await getContractReadOnly();
      if (contract) {
        // 检查合约可用性
        const isAvailable = await contract.isAvailable();
        if (isAvailable) {
          showStatusMessage("success", "Contract is available and ready for FHE operations!");
          await loadBudgetData();
        }
      }
      // 生成公钥用于演示
      generatePublicKey();
    } catch (error) {
      console.error("Initialization error:", error);
      showStatusMessage("error", "Initialization failed");
    }
  };

  // 加载预算数据
  const loadBudgetData = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;

      // 加载预算数据
      const budgetDataBytes = await contract.getData("budgetData");
      let budgetList: BudgetItem[] = [];
      
      if (budgetDataBytes && budgetDataBytes.length > 0) {
        try {
          const budgetStr = ethers.toUtf8String(budgetDataBytes);
          if (budgetStr.trim() !== '') {
            budgetList = JSON.parse(budgetStr);
          }
        } catch (e) {
          console.error("Error parsing budget data:", e);
        }
      }
      
      setBudgetItems(budgetList);
      
      // 记录加载操作
      addUserAction('view', 'Loaded budget data from contract');
    } catch (error) {
      console.error("Error loading budget data:", error);
      showStatusMessage("error", "Failed to load budget data");
    } finally {
      setIsRefreshing(false);
    }
  };

  // 显示状态消息
  const showStatusMessage = (status: "pending" | "success" | "error", message: string) => {
    setTransactionStatus({ visible: true, status, message });
    setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
  };

  // 添加用户操作记录
  const addUserAction = (type: UserAction['type'], details: string) => {
    const newAction: UserAction = {
      type,
      timestamp: Math.floor(Date.now() / 1000),
      details
    };
    setUserActions(prev => [newAction, ...prev]);
  };

  // 设置预算数据
  const setBudgetData = async () => {
    if (!isConnected || !address) {
      showStatusMessage("error", "Please connect wallet first");
      return;
    }

    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");

      // 创建新的预算项目数据
      const newBudgetItem: BudgetItem = {
        id: Date.now().toString(),
        name: `SubDAO Budget ${budgetItems.length + 1}`,
        allocatedAmount: Math.floor(Math.random() * 10000) + 1000,
        encryptedAmount: FHEEncryptNumber(Math.floor(Math.random() * 10000) + 1000),
        actualSpent: 0,
        budgetCategory: ['Operations', 'Development', 'Marketing', 'Research', 'General'][Math.floor(Math.random() * 5)],
        isEncrypted: true,
        createdAt: Math.floor(Date.now() / 1000)
      };

      const updatedBudgetItems = [...budgetItems, newBudgetItem];
      
      // 保存到合约
      await contract.setData("budgetData", ethers.toUtf8Bytes(JSON.stringify(updatedBudgetItems)));
      
      setBudgetItems(updatedBudgetItems);
      addUserAction('allocate', `Allocated ${newBudgetItem.allocatedAmount} to ${newBudgetItem.name}`);
      showStatusMessage("success", "Budget data encrypted and stored successfully with FHE!");
      
    } catch (error) {
      console.error("Error setting budget data:", error);
      showStatusMessage("error", "Failed to set budget data");
    }
  };

  // 获取并解密数据
  const getAndDecryptData = async () => {
    if (!isConnected || !address) {
      showStatusMessage("error", "Please connect wallet first");
      return;
    }

    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");

      // 获取加密数据
      const budgetDataBytes = await contract.getData("budgetData");
      if (!budgetDataBytes || budgetDataBytes.length === 0) {
        showStatusMessage("error", "No budget data found");
        return;
      }

      const budgetStr = ethers.toUtf8String(budgetDataBytes);
      if (!budgetStr || budgetStr.trim() === '') {
        showStatusMessage("error", "No budget data available");
        return;
      }

      const encryptedBudgetItems: BudgetItem[] = JSON.parse(budgetStr);
      
      // 模拟FHE解密过程：钱包签名 + 前端伪解密
      const message = `Decrypting budget data for ${address}`;
      await signMessageAsync({ message });
      await new Promise(resolve => setTimeout(resolve, 1500));

      // 前端伪解密
      const decryptedBudgetItems = encryptedBudgetItems.map(item => ({
        ...item,
        actualSpent: item.actualSpent,
        allocatedAmount: FHEDecryptNumber(item.encryptedAmount), // 模拟解密
        isEncrypted: false
      }));

      setBudgetItems(decryptedBudgetItems);
      addUserAction('decrypt', 'Decrypted budget data using wallet signature');
      showStatusMessage("success", "Budget data decrypted successfully!");
      
    } catch (error) {
      console.error("Error getting and decrypting data:", error);
      showStatusMessage("error", "Failed to get and decrypt data");
    }
  };

  // 搜索和筛选预算项目
  const filteredBudgetItems = budgetItems.filter(item => {
    const matchesSearch = item.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                         item.budgetCategory.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCategory = filterCategory === 'all' || item.budgetCategory === filterCategory;
    return matchesSearch && matchesCategory;
  });

  // 渲染数据统计
  const renderDataStatistics = () => {
    const totalAllocated = budgetItems.reduce((sum, item) => sum + (item.allocatedAmount || 0), 0);
    const totalSpent = budgetItems.reduce((sum, item) => sum + (item.actualSpent || 0), 0);
    const totalItems = budgetItems.length;

    return (
      <div className="stats-container">
        <div className="stat-card">
          <div className="stat-number">{totalItems}</div>
          <div className="stat-label">Total Budget Items</div>
        </div>
        <div className="stat-card">
          <div className="stat-number">{totalAllocated.toLocaleString()}</div>
          <div className="stat-label">Total Allocated</div>
        </div>
        <div className="stat-card">
          <div className="stat-number">{totalSpent.toLocaleString()}</div>
          <div className="stat-label">Total Spent</div>
        </div>
        <div className="stat-card">
          <div className="stat-number">
            {totalAllocated > 0 ? Math.round((totalSpent / totalAllocated) * 100) : 0}%
          </div>
          <div className="stat-label">Spending Rate</div>
        </div>
      </div>
    );
  };

  // 渲染用户操作历史
  const renderUserActionsHistory = () => {
    if (userActions.length === 0) {
      return <div className="no-data">No user actions recorded yet</div>;
    }

    return (
      <div className="actions-history">
        <h3>User Actions History</h3>
        {userActions.slice(0, 10).map((action, index) => (
          <div className="action-item" key={index}>
            <span className={`action-type action-${action.type}`}>{getActionIcon(action.type)}</span>
            <div className="action-details">
              <div className="action-text">{action.details}</div>
              <div className="action-time">
                {new Date(action.timestamp * 1000).toLocaleString()}
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  // 获取操作图标
  const getActionIcon = (type: UserAction['type']): string => {
    switch (type) {
      case 'view': return '👁️';
      case 'encrypt': return '🔒';
      case 'decrypt': return '🔓';
      case 'allocate': return '💰';
      case 'audit': return '🔍';
      default: return '⚡';
    }
  };

  // 渲染通知设置
  const renderNotifications = () => {
    return (
      <div className="notification-settings">
        <h3>System Notifications</h3>
        <div className="notification-toggle">
          <label className="toggle-switch">
            <input 
              type="checkbox" 
              checked={showNotifications} 
              onChange={(e) => setShowNotifications(e.target.checked)} 
            />
            <span className="slider"></span>
          </label>
          <span>Enable FHE Operation Notifications</span>
        </div>
        {showNotifications && (
          <div className="notification-alert">
            <div className="alert-icon">ℹ️</div>
            <span>New FHE encryption/decryption operations will be notified</span>
          </div>
        )}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="loading-screen">
        <div className="fhe-spinner"></div>
        <p>Initializing Private SubDAO FHE Management System...</p>
      </div>
    );
  }

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <div className="logo-icon">
            <div className="fhe-shield"></div>
          </div>
          <h1>SubDAO<span>FHE</span> Manager</h1>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={setBudgetData} 
            className="action-btn encrypt-btn"
            disabled={!isConnected}
          >
            Encrypt Budget Data
          </button>
          <button 
            onClick={getAndDecryptData} 
            className="action-btn decrypt-btn"
            disabled={!isConnected}
          >
            Decrypt & Audit
          </button>
          <div className="wallet-connect-wrapper">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </div>
      </header>

      <div className="main-content">
        <div className="content-grid">
          <div className="left-panel">
            <div className="stats-section">
              {renderDataStatistics()}
            </div>
            
            <div className="notifications-section">
              {renderNotifications()}
            </div>
          </div>

          <div className="center-panel">
            <div className="search-filter-section">
              <div className="search-box">
                <input
                  type="text"
                  placeholder="Search budget items..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="search-input"
                />
              </div>
              <div className="filter-box">
                <select 
                  value={filterCategory} 
                  onChange={(e) => setFilterCategory(e.target.value)}
                  className="filter-select"
                >
                  <option value="all">All Categories</option>
                  <option value="Operations">Operations</option>
                  <option value="Development">Development</option>
                  <option value="Marketing">Marketing</option>
                  <option value="Research">Research</option>
                  <option value="General">General</option>
                </select>
              </div>
            </div>

            <div className="budget-list-section">
              <div className="section-header">
                <h2>SubDAO Budget Management</h2>
                <button 
                  onClick={() => setShowEncryptModal(true)}
                  className="add-budget-btn"
                  disabled={!isConnected}
                >
                  + Add Budget Item
                </button>
              </div>

              <div className="budget-items-list">
                {filteredBudgetItems.length === 0 ? (
                  <div className="no-data">
                    <div className="no-data-icon">📊</div>
                    <p>No budget items found</p>
                    <button 
                      className="create-first-btn" 
                      onClick={() => setShowEncryptModal(true)}
                      disabled={!isConnected}
                    >
                      Create First Budget Item
                    </button>
                  </div>
                ) : (
                  filteredBudgetItems.map((item) => (
                    <div className="budget-item" key={item.id}>
                      <div className="item-header">
                        <h3>{item.name}</h3>
                        <span className={`category-tag ${item.budgetCategory.toLowerCase().replace(/\s+/g, '-')}`}>
                          {item.budgetCategory}
                        </span>
                      </div>
                      <div className="item-details">
                        <div className="detail-row">
                          <span className="detail-label">Allocated:</span>
                          <span className="detail-value allocated">
                            {item.allocatedAmount.toLocaleString()}
                          </span>
                        </div>
                        <div className="detail-row">
                          <span className="detail-label">Actual Spent:</span>
                          <span className="detail-value spent">
                            {item.actualSpent.toLocaleString()}
                          </span>
                        </div>
                        <div className="detail-row">
                          <span className="detail-label">Category:</span>
                          <span className="detail-value">{item.budgetCategory}</span>
                        </div>
                        <div className="detail-row">
                          <span className="detail-label">Status:</span>
                          <span className="detail-value">
                            {item.isEncrypted ? '🔒 Encrypted' : '🔓 Decrypted'}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="right-panel">
          <div className="actions-history-section">
            {renderUserActionsHistory()}
          </div>
        </div>
      </div>

      {showEncryptModal && (
        <div className="modal-overlay">
          <div className="simple-modal">
            <div className="modal-header">
              <h3>Encrypt Budget Data</h3>
              <button onClick={() => setShowEncryptModal(false)} className="close-btn">×</button>
            </div>
            <div className="modal-body">
              <p>Preparing to encrypt new budget data using Zama FHE technology...</p>
              <p>This will securely store allocation amounts with privacy-preserving encryption.</p>
            </div>
            <div className="modal-footer">
              <button onClick={() => setShowEncryptModal(false)} className="cancel-btn">
                Cancel
              </button>
              <button 
                onClick={setBudgetData} 
                className="confirm-btn"
                disabled={!isConnected}
              >
                {isConnected ? 'Encrypt with FHE' : 'Connect Wallet First'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showDecryptModal && (
        <div className="modal-overlay">
          <div className="simple-modal">
            <div className="modal-header">
              <h3>Decrypt & Audit Data</h3>
              <button onClick={() => setShowDecryptModal(false)} className="close-btn">×</button>
            </div>
            <div className="modal-body">
              <p>Decrypting budget data using your wallet signature...</p>
              <p>This enables secure audit of FHE-encrypted financial information.</p>
            </div>
            <div className="modal-footer">
              <button onClick={() => setShowDecryptModal(false)} className="cancel-btn">
                Cancel
              </button>
              <button 
                onClick={getAndDecryptData} 
                className="confirm-btn"
                disabled={!isConnected}
              >
                {isConnected ? 'Decrypt with Wallet' : 'Connect Wallet First'}
              </button>
            </div>
          </div>
        </div>
      )}

      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="fhe-spinner"></div>}
              {transactionStatus.status === "success" && <div className="success-icon">✓</div>}
              {transactionStatus.status === "error" && <div className="error-icon">✗</div>}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;